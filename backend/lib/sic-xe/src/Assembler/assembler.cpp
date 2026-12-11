#include "assembler/assembler.hpp"

#include <algorithm>
#include <cctype>
#include <cstdio>
#include <optional>
#include <set>
#include <unordered_map>

#include "assembler/parser.hpp"

namespace sicxe {
namespace {

using i64 = std::int64_t;

std::string upper(std::string_view s) {
  std::string r(s);
  for (char& c : r) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
  return r;
}

std::string hex(i64 v, int width = 1) {
  char buf[32];
  std::snprintf(buf, sizeof buf, "0x%0*llX", width, static_cast<unsigned long long>(v));
  return buf;
}

struct Symbol {
  std::string name;
  Value value;
  int line;
  int column;
};

// A literal's hidden symbol starts with '=': no identifier can, so it never collides.
bool isHiddenName(const std::string& name) { return !name.empty() && name.front() == '='; }

void collectReferences(const ExprPtr& expr, std::vector<SymbolReference>& out, int line) {
  if (!expr) return;
  if (expr->kind == ExprNode::Kind::Symbol) {
    if (isHiddenName(expr->name)) return;
    out.push_back({expr->name, line, expr->column, static_cast<int>(expr->name.size())});
    return;
  }
  collectReferences(expr->lhs, out, line);
  collectReferences(expr->rhs, out, line);
}

// One control section: its own location counter, symbol scope and output image.
struct Section {
  std::string name;
  std::unordered_map<std::string, Symbol> symbols;
  CodeMemory mem;
  std::vector<Relocation> relocs;
  i64 lc = 0, startAddr = 0, highWater = 0;
  std::optional<i64> orgReturn, base;
  bool baseRelative = false;               // BASE holds a label of the section, not a constant
  bool entry = false;                       // opened by ENTRY
  int startLine = 0, startCol = 0;          // the START/ENTRY statement
  int endOperandLine = 0;                   // first section only: the END that names a transfer address
  std::optional<i64> transfer;
  std::unordered_map<std::string, std::string> externs;  // EXTREF: upper-case key -> declared name
  std::vector<std::string> refers;                       // EXTREF names in order, for the R record
  struct Extdef { std::string name; int line, column; };
  std::vector<Extdef> extdefs;
  std::vector<ModRecord> mods;
  std::vector<int> fixedLines;                           // lines whose address field no M record can fix
};

// The statement as written, without its label and comment: "+JSUB RDREC".
std::string statementText(const Statement& st) {
  const std::size_t from = st.mnemonicCol > 0 ? static_cast<std::size_t>(st.mnemonicCol - 1) : 0;
  std::string text = from < st.source.size() ? st.source.substr(from) : std::string();
  bool inQuote = false;
  for (std::size_t i = 0; i < text.size(); ++i) {
    if (text[i] == '\'') inQuote = !inQuote;
    else if (text[i] == ';' && !inQuote) { text.resize(i); break; }
  }
  while (!text.empty() && std::isspace(static_cast<unsigned char>(text.back()))) text.pop_back();
  return text;
}

// One Engine = one assembly run. All state is local, so Assembler is reentrant.
class Engine {
 public:
  Engine(const AssemblerOptions& opt, std::string_view src) : opt_(opt) {
    sects_.emplace_back();
    limit_ = opt.memoryLimit ? static_cast<i64>(opt.memoryLimit)
                             : (opt.mode == ArchMode::Sic ? 0x8000 : 0x100000);
    int lineNo = 0;
    std::size_t pos = 0;
    for (;;) {
      const std::size_t nl = src.find('\n', pos);
      const std::string_view line = src.substr(pos, nl == std::string_view::npos ? nl : nl - pos);
      ++lineNo;
      if (auto st = parseLine(line, lineNo, diags_)) stmts_.push_back(std::move(*st));
      if (nl == std::string_view::npos) break;
      pos = nl + 1;
    }
  }

  AssemblyResult run() {
    placeLiteralPools();
    pass1();
    checkExtdefs();
    pass2();
    if (!sawEnd_) diags_.warning(stmts_.empty() ? 1 : stmts_.back().line, 0, "Missing END directive");
    if (!sawEnd_ || !entrySet_) entry_ = sects_[0].startAddr;

    AssemblyResult r;
    for (std::size_t i = 0; i < sects_.size(); ++i) r.object.sections.push_back(objectSection(i));
    r.memory = std::move(sects_[0].mem);
    r.info.diagnostics = diags_.sorted();
    r.info.programName = programName_;
    r.info.startAddress = static_cast<std::size_t>(sects_[0].startAddr);
    r.info.length = static_cast<std::size_t>(std::max<i64>(0, sects_[0].highWater - sects_[0].startAddr));
    r.info.entryPoint = static_cast<std::size_t>(entry_);
    r.info.relocations = std::move(sects_[0].relocs);
    for (const Section& section : sects_) {
      for (const auto& [_, s] : section.symbols) {
        if (isHiddenName(s.name)) continue;
        r.info.symbols.emplace(s.name, s.value.value);  // a name defined in two sections shows the first
        r.info.symbolDefinitions.push_back(
            {s.name, s.value.value, s.line, s.column, static_cast<int>(s.name.size())});
      }
    }
    for (const Statement& st : stmts_) {
      collectReferences(st.expr, r.info.symbolReferences, st.line);
      for (const DataItem& item : st.items)
        collectReferences(item.expr, r.info.symbolReferences, st.line);
      if (st.literalPool && st.valid && !st.bytes.empty())
        r.info.literals.push_back({st.literalText, st.bytes, st.address, st.section, st.line});
      if (st.valid && st.inst && !st.bytes.empty() && st.section == 0) {
        r.info.instructionSourceMap.push_back({
            static_cast<std::size_t>(st.address), st.bytes.size(), st.line});
      }
    }
    std::stable_sort(r.info.symbolDefinitions.begin(), r.info.symbolDefinitions.end(),
                     [](const SymbolLocation& a, const SymbolLocation& b) {
                       return a.line == b.line ? a.column < b.column : a.line < b.line;
                     });
    std::stable_sort(r.info.symbolReferences.begin(), r.info.symbolReferences.end(),
                     [](const SymbolReference& a, const SymbolReference& b) {
                       return a.line == b.line ? a.column < b.column : a.line < b.line;
                     });
    r.info.listing = std::move(listing_);
    return r;
  }

 private:
  // ======================= helpers =========================================
  Section& cur() { return sects_[cur_]; }

  // Beck 2.3.1. Names each literal use after the pool it will land in, and adds one synthetic
  // BYTE per distinct literal at every pool position: after LTORG, before CSECT and END, and
  // at the end of the file. Pass 1 and 2 then treat a literal as a label of that BYTE.
  void placeLiteralPools() {
    std::vector<Statement> out;
    out.reserve(stmts_.size());
    struct Pending { std::string text; std::vector<byte_t> bytes; std::string name; };
    std::vector<Pending> pending;
    int pool = 0;
    auto flush = [&](int line) {
      for (const Pending& p : pending) {
        Statement st;
        st.line = line;
        st.source = "*       " + p.text;
        st.label = p.name;
        st.labelCol = 1;
        st.mnemonic = "BYTE";
        st.mnemonicCol = 9;
        st.operandCol = 9;
        st.directive = DirectiveKind::Byte;
        st.items.push_back(DataItem{true, p.bytes, nullptr});
        st.literalText = p.text;
        st.literalPool = true;
        out.push_back(std::move(st));
      }
      if (!pending.empty()) ++pool;
      pending.clear();
    };
    for (Statement& st : stmts_) {
      const bool closes = st.directive == DirectiveKind::Csect || st.directive == DirectiveKind::End;
      if (closes) flush(st.line);
      if (!st.literalText.empty()) {
        // The name carries the bytes in hex, so a case-insensitive symbol table keeps =C'a' and =C'A' apart.
        std::string key = st.literalText.substr(0, 2);
        char digits[4];
        for (byte_t b : st.literalBytes) { std::snprintf(digits, sizeof digits, "%02X", b); key += digits; }
        const std::string name = key + "#" + std::to_string(pool);
        const bool known = std::any_of(pending.begin(), pending.end(), [&](const Pending& p) { return p.name == name; });
        if (!known) pending.push_back({st.literalText, st.literalBytes, name});
        st.expr = [&] {
          auto node = std::make_shared<ExprNode>(*st.expr);
          node->name = name;
          return ExprPtr(node);
        }();
      }
      const bool ltorg = st.directive == DirectiveKind::Ltorg;
      const int line = st.line;
      out.push_back(std::move(st));
      if (ltorg) flush(line);
    }
    flush(out.empty() ? 1 : out.back().line);
    stmts_ = std::move(out);
  }

  // An EXTDEF symbol must be defined by the end of its own section.
  void checkExtdefs() {
    for (const Section& section : sects_)
      for (const auto& def : section.extdefs)
        if (!section.symbols.count(upper(def.name)))
          diags_.error(def.line, def.column, "EXTDEF names " + def.name + ", which this section does not define");
  }

  ControlSection objectSection(std::size_t index) const {
    const Section& section = sects_[index];
    ControlSection out;
    out.name = section.name;
    out.start = static_cast<std::size_t>(section.startAddr);
    out.length = static_cast<std::size_t>(std::max<i64>(0, section.highWater - section.startAddr));
    for (const auto& [address, bytes] : section.mem.segments())
      out.text.push_back({address, std::vector<std::uint8_t>(bytes.begin(), bytes.end())});
    if (section.transfer) out.transfer = static_cast<std::size_t>(*section.transfer);
    out.entry = section.entry;
    out.startLine = section.startLine;
    out.endOperandLine = section.endOperandLine;
    std::set<std::string> defined;
    for (const auto& def : section.extdefs) {
      const auto symbol = section.symbols.find(upper(def.name));
      if (symbol == section.symbols.end() || !defined.insert(symbol->first).second) continue;
      out.defines.push_back({symbol->second.name, static_cast<std::size_t>(symbol->second.value.value)});
      if (!symbol->second.value.relocatable()) out.absoluteDefines.insert(symbol->second.name);
    }
    out.refers = section.refers;
    out.mods = section.mods;
    out.fixedFieldLines = section.fixedLines;
    for (const auto& [_, symbol] : section.symbols) {
      if (isHiddenName(symbol.name)) continue;
      out.symbols[symbol.name] = symbol.value.value;
      if (!symbol.value.relocatable()) out.absoluteSymbols.insert(symbol.name);
    }
    for (const Statement& st : stmts_) {
      if (st.section != static_cast<int>(index) || !st.valid || st.bytes.empty()) continue;
      if (st.literalPool) out.literals.push_back({st.literalText, st.bytes, static_cast<std::size_t>(st.address)});
      if (!st.inst && st.directive != DirectiveKind::Byte && st.directive != DirectiveKind::Word) continue;
      out.notes.push_back({static_cast<std::size_t>(st.address), st.bytes.size(), st.line, statementText(st)});
    }
    return out;
  }

  // External terms are accepted only where the caller can turn them into M records.
  std::optional<Value> eval(const Statement& st, const ExprPtr& e, bool forward, bool allowExternals = false) {
    EvalContext ctx;
    ctx.location = st.address;
    ctx.section = cur().name;
    ctx.forwardRefsAllowed = forward;
    ctx.lookup = [this, &st](const std::string& n) -> std::optional<Value> {
      const std::string key = upper(n);
      auto it = cur().symbols.find(key);
      if (it != cur().symbols.end()) {
        Value local = it->second.value;
        local.terms.clear();  // an EQU * value already holds its own term
        if (local.relocDegree == 1) local.terms.push_back({'+', cur().name, true});
        return local;
      }
      if (const auto ext = cur().externs.find(key); ext != cur().externs.end()) {
        Value external{0, 0};
        external.terms.push_back({'+', ext->second, false});
        return external;
      }
      for (std::size_t i = 0; i < sects_.size(); ++i) {
        if (i == cur_ || !sects_[i].symbols.count(key)) continue;
        diags_.error(st.line, st.operandCol, n + " is defined in section " +
                                                 (sects_[i].name.empty() ? "(unnamed)" : sects_[i].name) +
                                                 "; add it to EXTREF");
        return Value{0, 0};  // reported once, here
      }
      return std::nullopt;
    };
    auto v = evaluate(*e, ctx, st.line, diags_);
    if (v && !allowExternals && v->firstExternal()) {
      err(st, st.operandCol, "an external symbol (" + v->firstExternal()->name +
                                 ") can only be used in a format-4 address or WORD");
      return std::nullopt;
    }
    return v;
  }

  void err(const Statement& st, int col, const std::string& m) { diags_.error(st.line, col, m); }

  // The modification records of an address field, one per term in source order (Beck
  // Fig. 3.9). Terms that name the section itself cancel in pairs: ENDA-LISTA has none.
  void addMods(const Statement& st, const Value& v, std::size_t address, unsigned halfBytes) {
    std::vector<Term> terms = v.terms;
    for (;;) {
      const auto isLocal = [](char sign) { return [sign](const Term& t) { return t.local && t.sign == sign; }; };
      const auto plus = std::find_if(terms.begin(), terms.end(), isLocal('+'));
      const auto minus = std::find_if(terms.begin(), terms.end(), isLocal('-'));
      if (plus == terms.end() || minus == terms.end()) break;
      terms.erase(std::max(plus, minus));
      terms.erase(std::min(plus, minus));
    }
    for (const Term& term : terms) cur().mods.push_back({address, halfBytes, term.sign, term.name, st.line});
    if (v.relocDegree == 1) cur().relocs.push_back({address, halfBytes});
  }

  void defineLabel(const Statement& st, Value v) {
    if (st.label.empty()) return;
    auto [it, inserted] = cur().symbols.emplace(upper(st.label), Symbol{st.label, v, st.line, st.labelCol});
    if (!inserted)
      err(st, st.labelCol, "Duplicate symbol '" + st.label + "' (first defined on line " +
                               std::to_string(it->second.line) + ")");
  }

  // Evaluates an expression that must be known in pass 1 and lie in [lo, hi].
  std::optional<i64> pass1Value(const Statement& st, const char* what, i64 lo, i64 hi,
                                bool allowRelocatable) {
    auto v = eval(st, st.expr, /*forward=*/false);
    if (!v) return std::nullopt;
    if (v->relocatable() && !allowRelocatable) {
      err(st, st.operandCol, std::string(what) + " must be an absolute expression");
      return std::nullopt;
    }
    if (v->value < lo || v->value > hi) {
      err(st, st.operandCol, std::string(what) + " " + std::to_string(v->value) + " is out of range (" +
                                 std::to_string(lo) + ".." + std::to_string(hi) + ")");
      return std::nullopt;
    }
    return v->value;
  }

  // ======================= pass 1 ==========================================
  void pass1() {
    for (Statement& st : stmts_) {
      st.address = cur().lc;
      st.section = static_cast<int>(cur_);
      if (ended_) {
        if (st.directive == DirectiveKind::Csect && !warnedCsectAfterEnd_) {
          diags_.warning(st.line, st.mnemonicCol, "CSECT after END is ignored");
          warnedCsectAfterEnd_ = warnedAfterEnd_ = true;
        } else if (!warnedAfterEnd_) {
          diags_.warning(st.line, 1, "Statements after END are ignored");
          warnedAfterEnd_ = true;
        }
        st.valid = false;
        continue;
      }
      if (st.directive) {
        pass1Directive(st);
      } else if (st.inst) {
        defineLabel(st, Value{cur().lc, 1});
        pass1Instruction(st);
      } else {
        defineLabel(st, Value{cur().lc, 1});  // label-only (or unparsable) line
      }
      if (st.directive || st.inst) seenCode_ = true;
      cur().lc += st.size;
      cur().highWater = std::max(cur().highWater, cur().lc);
      if (cur().lc > limit_ && !overflowReported_) {
        err(st, 1, "Program exceeds the " + hex(limit_) + "-byte address space");
        overflowReported_ = true;
      }
    }
  }

  void pass1Instruction(Statement& st) {
    const InstructionDef& d = *st.inst;
    if (st.relativeMode != RelativeMode::Automatic) {
      if (st.extended) {
        err(st, st.mnemonicCol, "',p' and ',b' cannot be used with format 4");
        st.valid = false;
      }
      if (opt_.mode == ArchMode::Sic) {
        err(st, st.mnemonicCol, "',p' and ',b' are not available in SIC mode");
        st.valid = false;
      }
    }
    if (st.extended && !d.allowsExtended()) {
      err(st, st.mnemonicCol, st.mnemonic + " cannot use format 4");
      st.valid = false;
    }
    if (opt_.mode == ArchMode::Sic) {
      if (!d.sic) { err(st, st.mnemonicCol, st.mnemonic + " is not available in SIC mode"); st.valid = false; }
      if (st.extended) { err(st, st.mnemonicCol, "Format 4 is not available in SIC mode"); st.valid = false; }
      if (d.schema == OperandSchema::Memory && st.mode != AddrMode::Simple) {
        err(st, st.operandCol, "Immediate and indirect addressing are not available in SIC mode");
        st.valid = false;
      }
      st.size = 3;
      return;
    }
    st.size = d.format == 1 ? 1 : d.format == 2 ? 2 : (st.extended ? 4 : 3);
  }

  void pass1Directive(Statement& st) {
    if (!st.valid) { defineLabel(st, Value{cur().lc, 1}); return; }
    switch (*st.directive) {
      case DirectiveKind::Start:
      case DirectiveKind::Entry:
        if (seenCode_) {
          err(st, st.mnemonicCol, st.mnemonic + " must be the first statement");
        } else if (auto v = pass1Value(st, "START address", 0, limit_ - 1, false)) {
          cur().lc = cur().startAddr = cur().highWater = *v;
          st.address = cur().lc;
          programName_ = cur().name = st.label;
          cur().entry = *st.directive == DirectiveKind::Entry;
          cur().startLine = st.line;
          cur().startCol = st.mnemonicCol;
        }
        defineLabel(st, Value{cur().lc, 1});
        break;
      case DirectiveKind::Csect:
        if (opt_.mode == ArchMode::Sic) err(st, st.mnemonicCol, "control sections and external symbols need SIC/XE");
        if (st.label.empty()) err(st, st.mnemonicCol, "CSECT requires a label");
        if (!reportedNonzeroStart_ && sects_[0].startAddr != 0) {
          diags_.error(sects_[0].startLine, sects_[0].startCol, "START must be 0 when the file has control sections");
          reportedNonzeroStart_ = true;
        }
        sects_.emplace_back();
        cur_ = sects_.size() - 1;
        cur().name = st.label;
        cur().startLine = st.line;
        cur().startCol = st.mnemonicCol;
        st.section = static_cast<int>(cur_);
        st.address = 0;
        defineLabel(st, Value{0, 1});
        break;
      case DirectiveKind::Extdef:
      case DirectiveKind::Extref:
        if (opt_.mode == ArchMode::Sic) {
          err(st, st.mnemonicCol, "control sections and external symbols need SIC/XE");
        } else {
          for (const auto& [name, column] : st.names) {
            if (*st.directive == DirectiveKind::Extdef) cur().extdefs.push_back({name, st.line, column});
            else if (cur().externs.emplace(upper(name), name).second) cur().refers.push_back(name);
          }
        }
        defineLabel(st, Value{cur().lc, 1});
        break;
      case DirectiveKind::End:
        ended_ = sawEnd_ = true;
        defineLabel(st, Value{cur().lc, 1});
        break;
      case DirectiveKind::Byte:
        for (const auto& it : st.items) st.size += it.isLiteral ? static_cast<i64>(it.literal.size()) : 1;
        defineLabel(st, Value{cur().lc, 1});
        break;
      case DirectiveKind::Word:
        st.size = 3 * static_cast<i64>(st.items.size());
        defineLabel(st, Value{cur().lc, 1});
        break;
      case DirectiveKind::Resb:
      case DirectiveKind::Resw: {
        const i64 unit = *st.directive == DirectiveKind::Resw ? 3 : 1;
        if (auto n = pass1Value(st, "Reservation count", 0, limit_ / unit, false)) st.size = *n * unit;
        defineLabel(st, Value{cur().lc, 1});
        break;
      }
      case DirectiveKind::Base:
      case DirectiveKind::Nobase:
      case DirectiveKind::Ltorg:
        defineLabel(st, Value{cur().lc, 1});
        break;
      case DirectiveKind::Equ:
        if (st.label.empty()) err(st, st.mnemonicCol, "EQU requires a label");
        else if (auto v = eval(st, st.expr, false)) defineLabel(st, *v);
        break;
      case DirectiveKind::Org:
        if (st.expr) {
          if (auto v = pass1Value(st, "ORG address", 0, limit_, true)) {
            if (!cur().orgReturn) cur().orgReturn = cur().lc;
            cur().lc = *v;
          }
        } else if (cur().orgReturn) {
          cur().lc = *cur().orgReturn;
          cur().orgReturn.reset();
        } else {
          err(st, st.mnemonicCol, "ORG without an operand has no previous location to restore");
        }
        st.address = cur().lc;
        defineLabel(st, Value{cur().lc, 1});
        break;
    }
  }

  // ======================= pass 2 ==========================================
  void pass2() {
    for (Statement& st : stmts_) {
      cur_ = static_cast<std::size_t>(st.section);
      if (st.valid) {
        if (st.directive) pass2Directive(st);
        else if (st.inst) pass2Instruction(st);
      }
      appendListing(st);
    }
  }

  void emit(Statement& st, std::vector<byte_t> bytes) {
    for (std::size_t i = 0; i < bytes.size(); ++i) {
      const auto addr = static_cast<std::size_t>(st.address) + i;
      if (cur().mem.contains(addr)) {
        err(st, st.mnemonicCol, "Output overlaps previously assembled bytes at " + hex(static_cast<i64>(addr), 4));
        st.valid = false;
        return;
      }
      cur().mem.write(addr, bytes[i]);
    }
    st.bytes = std::move(bytes);
  }

  std::optional<i64> absolute(const Statement& st, const ExprPtr& e, const char* what, i64 lo, i64 hi) {
    auto v = eval(st, e, true);
    if (!v) return std::nullopt;
    if (v->relocatable()) { err(st, st.operandCol, std::string(what) + " must be absolute"); return std::nullopt; }
    if (v->value < lo || v->value > hi) {
      err(st, st.operandCol, std::string(what) + " " + std::to_string(v->value) + " is out of range (" +
                                 std::to_string(lo) + ".." + std::to_string(hi) + ")");
      return std::nullopt;
    }
    return v->value;
  }

  void pass2Directive(Statement& st) {
    switch (*st.directive) {
      case DirectiveKind::Byte: {
        std::vector<byte_t> out;
        for (const auto& item : st.items) {
          if (item.isLiteral) { out.insert(out.end(), item.literal.begin(), item.literal.end()); continue; }
          auto v = eval(st, item.expr, true);
          if (!v) return;
          if (v->value < -128 || v->value > 255) { err(st, st.operandCol, "BYTE value " + std::to_string(v->value) + " does not fit in 8 bits"); return; }
          out.push_back(static_cast<byte_t>(v->value & 0xFF));
        }
        emit(st, std::move(out));
        break;
      }
      case DirectiveKind::Word: {
        std::vector<byte_t> out;
        for (std::size_t i = 0; i < st.items.size(); ++i) {
          auto v = eval(st, st.items[i].expr, true, /*allowExternals=*/true);
          if (!v) return;
          if (v->value < -(i64{1} << 23) || v->value >= (i64{1} << 24)) {
            err(st, st.operandCol, "WORD value " + std::to_string(v->value) + " does not fit in 24 bits");
            return;
          }
          const auto u = static_cast<std::uint32_t>(v->value) & 0xFFFFFF;
          out.push_back(static_cast<byte_t>(u >> 16));
          out.push_back(static_cast<byte_t>(u >> 8));
          out.push_back(static_cast<byte_t>(u));
          addMods(st, *v, static_cast<std::size_t>(st.address) + 3 * i, 6);
        }
        emit(st, std::move(out));
        break;
      }
      case DirectiveKind::Base:
        if (auto v = eval(st, st.expr, true)) {
          cur().base = v->value;
          cur().baseRelative = v->relocatable();
        }
        break;
      case DirectiveKind::Nobase:
        cur().base.reset();
        break;
      case DirectiveKind::End:
        if (st.expr) {
          sects_[0].endOperandLine = st.line;
          const std::size_t here = cur_;
          cur_ = 0;  // the operand names a label of the first section, wherever END sits
          const auto v = eval(st, st.expr, true);
          cur_ = here;
          if (v) { entry_ = v->value; entrySet_ = true; sects_[0].transfer = v->value; }
        }
        break;
      default: break;  // START, RESB, RESW, EQU, ORG: no object bytes
    }
  }

  void pass2Instruction(Statement& st) {
    const InstructionDef& d = *st.inst;
    const byte_t op = d.opcode;
    switch (d.schema) {
      case OperandSchema::None:
        if (d.format == 1) emit(st, {op});
        else emit(st, {static_cast<byte_t>(opt_.mode == ArchMode::Sic ? op : op | 0x03), 0, 0});
        break;
      case OperandSchema::Reg:
        emit(st, {op, static_cast<byte_t>(st.reg1 << 4)});
        break;
      case OperandSchema::RegReg:
        emit(st, {op, static_cast<byte_t>((st.reg1 << 4) | st.reg2)});
        break;
      case OperandSchema::RegCount:
        if (auto n = absolute(st, st.expr, "Shift count", 1, 16))
          emit(st, {op, static_cast<byte_t>((st.reg1 << 4) | (*n - 1))});
        break;
      case OperandSchema::Number:
        if (auto n = absolute(st, st.expr, "Service number", 0, 15))
          emit(st, {op, static_cast<byte_t>(*n << 4)});
        break;
      case OperandSchema::Memory:
        if (opt_.mode == ArchMode::Sic) encodeSic(st); else encodeXe(st);
        break;
    }
  }

  void encodeSic(Statement& st) {
    auto v = eval(st, st.expr, true);
    if (!v) return;
    if (v->value < 0 || v->value > 0x7FFF) {
      err(st, st.operandCol, "Address " + std::to_string(v->value) + " does not fit SIC's 15-bit field");
      return;
    }
    if (v->relocatable()) cur().fixedLines.push_back(st.line);  // SIC's 15-bit address has no M record
    const auto a = static_cast<unsigned>(v->value);
    emit(st, {st.inst->opcode, static_cast<byte_t>((st.indexed ? 0x80 : 0) | (a >> 8)),
              static_cast<byte_t>(a & 0xFF)});
  }

  void encodeXe(Statement& st) {
    auto v = eval(st, st.expr, true, /*allowExternals=*/true);
    if (!v) return;
    if (v->firstExternal() && !st.extended) {
      err(st, st.operandCol, v->firstExternal()->name + " is an external reference; use +" +
                                 statementText(st) + " (format 4)");
      return;
    }

    const unsigned n = st.mode != AddrMode::Immediate;
    const unsigned i = st.mode != AddrMode::Indirect;
    const byte_t op = static_cast<byte_t>(st.inst->opcode | (n << 1) | i);
    const unsigned x = st.indexed ? 1 : 0;
    const bool absImmediate = st.mode == AddrMode::Immediate && !v->relocatable();

    // ---- format 4: e=1, b=p=0, 20-bit field ---------------------------------
    if (st.extended) {
      if (v->value < 0 || v->value > 0xFFFFF) {
        err(st, st.operandCol, "Format-4 value " + std::to_string(v->value) + " is out of range (0.." + hex(0xFFFFF) + ")");
        return;
      }
      const auto a = static_cast<unsigned>(v->value);
      addMods(st, *v, static_cast<std::size_t>(st.address) + 1, 5);
      emit(st, {op, static_cast<byte_t>((x << 7) | 0x10 | (a >> 16)), static_cast<byte_t>(a >> 8),
                static_cast<byte_t>(a)});
      return;
    }

    // ---- format 3: pick b/p/direct --------------------------------------------
    unsigned b = 0, p = 0;
    i64 disp = 0;
    if (st.relativeMode != RelativeMode::Automatic && absImmediate) {
      err(st, st.mnemonicCol,
          "Forced relative addressing cannot be used with an absolute immediate constant");
      return;
    }
    if (absImmediate) {
      if (v->value < 0 || v->value > 4095) {
        err(st, st.operandCol, "Immediate constant " + std::to_string(v->value) +
                                   " does not fit in 12 bits; use +" + st.mnemonic + " for format 4");
        return;
      }
      disp = v->value;
    } else {
      const i64 ta = v->value;
      const i64 pcDisp = ta - (st.address + 3);
      if (st.relativeMode == RelativeMode::PcRelative) {
        if (pcDisp < -2048 || pcDisp > 2047) {
          err(st, st.operandCol, "Forced PC-relative displacement " + std::to_string(pcDisp) +
                                  " is out of range (-2048..2047)");
          return;
        }
        p = 1;
        disp = pcDisp;
      } else if (st.relativeMode == RelativeMode::BaseRelative) {
        if (!cur().base) {
          err(st, st.mnemonicCol, "Base-relative addressing (,b) requires an active BASE directive");
          return;
        }
        const i64 baseDisp = ta - *cur().base;
        if (baseDisp < 0 || baseDisp > 4095) {
          err(st, st.operandCol, "Forced base-relative displacement " + std::to_string(baseDisp) +
                                  " is out of range (0..4095)");
          return;
        }
        b = 1;
        disp = baseDisp;
      } else if (pcDisp >= -2048 && pcDisp <= 2047) {
        p = 1; disp = pcDisp;
      } else if (cur().base && ta - *cur().base >= 0 && ta - *cur().base <= 4095) {
        b = 1; disp = ta - *cur().base;
      } else if (ta >= 0 && ta <= 4095) {
        disp = ta;
        if (v->relocatable()) {
          diags_.warning(st.line, st.operandCol, "Direct addressing of a relocatable operand cannot be relocated; consider +" + st.mnemonic);
          cur().fixedLines.push_back(st.line);
        }
      } else {
        err(st, st.operandCol, "Target " + hex(ta, 4) + " is out of format-3 range (PC displacement " +
                                   std::to_string(pcDisp) + (cur().base ? ", base displacement " + std::to_string(ta - *cur().base) : ", no BASE active") +
                                   "); use +" + st.mnemonic + " for format 4");
        return;
      }
    }
    // A displacement is measured from PC or BASE. It stays right when the code moves only if
    // the target moves with it: an absolute target reached PC-relatively (or a target and a
    // BASE of different kinds) is right only where it was assembled.
    if ((p == 1 && !v->relocatable()) || (b == 1 && v->relocatable() != cur().baseRelative))
      cur().fixedLines.push_back(st.line);
    const unsigned field = static_cast<unsigned>(disp) & 0xFFF;
    emit(st, {op, static_cast<byte_t>((x << 7) | (b << 6) | (p << 5) | (field >> 8)),
              static_cast<byte_t>(field & 0xFF)});
  }

  void appendListing(const Statement& st) {
    std::string bytes;
    char buf[8];
    for (std::size_t k = 0; k < st.bytes.size() && k < 6; ++k) {
      std::snprintf(buf, sizeof buf, "%02X", st.bytes[k]);
      bytes += buf;
    }
    if (st.bytes.size() > 6) bytes += "..";
    char line[512];
    std::snprintf(line, sizeof line, "%04llX  %-14s  %s\n", static_cast<unsigned long long>(st.address),
                  bytes.c_str(), st.source.c_str());
    listing_ += line;
  }

  // ======================= state ===========================================
  const AssemblerOptions& opt_;
  std::vector<Section> sects_;
  std::size_t cur_ = 0;
  i64 limit_ = 0;
  Diagnostics diags_;
  std::vector<Statement> stmts_;
  std::string listing_, programName_;
  i64 entry_ = 0;
  bool seenCode_ = false, ended_ = false, sawEnd_ = false, entrySet_ = false;
  bool warnedAfterEnd_ = false, overflowReported_ = false;
  bool warnedCsectAfterEnd_ = false, reportedNonzeroStart_ = false;
};

}  // namespace

AssemblyResult Assembler::assembleDetailed(std::string_view code) const {
  return Engine(options_, code).run();
}

void Assembler::clear() noexcept {
  last_ = {};
}

CodeMemory Assembler::assemble(std::string code) {
  AssemblyResult r = assembleDetailed(code);
  const bool ok = r.ok();  // must be evaluated before r.info is moved from
  last_ = std::move(r.info);
  if (!ok) throw AssemblyError(last_.diagnostics);
  return std::move(r.memory);
}

}  // namespace sicxe
