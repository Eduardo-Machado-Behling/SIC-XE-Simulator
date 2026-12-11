#include "assembler/parser.hpp"

#include <cctype>
#include <cstring>

namespace sicxe {
namespace {

std::string toUpper(std::string_view s) {
  std::string r(s);
  for (char& c : r) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
  return r;
}

bool isIdentifier(std::string_view s) {
  if (s.empty() || !(std::isalpha(static_cast<unsigned char>(s[0])) || s[0] == '_')) return false;
  for (char c : s)
    if (!(std::isalnum(static_cast<unsigned char>(c)) || c == '_')) return false;
  return true;
}

bool isSpace(char c) { return std::isspace(static_cast<unsigned char>(c)) != 0; }

std::string_view operationMnemonic(std::string_view operation) {
  if (!operation.empty() && operation.front() == '+') operation.remove_prefix(1);
  const std::size_t modifier = operation.find(',');
  if (modifier != std::string_view::npos) operation = operation.substr(0, modifier);
  return operation;
}

std::string_view stripComment(std::string_view line) {
  bool inQuote = false;
  for (std::size_t i = 0; i < line.size(); ++i) {
    if (line[i] == '\'') inQuote = !inQuote;
    else if (line[i] == ';' && !inQuote) return line.substr(0, i);
  }
  return line;
}

struct Field { std::string text; int col; };

// Splits on commas that are outside C'..' / X'..' literals; trims each field.
std::vector<Field> splitOperands(std::string_view s, int baseCol) {
  std::vector<Field> out;
  if (s.empty()) return out;
  bool inQuote = false;
  std::size_t start = 0;
  auto push = [&](std::size_t b, std::size_t e) {
    while (b < e && isSpace(s[b])) ++b;
    while (e > b && isSpace(s[e - 1])) --e;
    out.push_back({std::string(s.substr(b, e - b)), baseCol + static_cast<int>(b)});
  };
  for (std::size_t i = 0; i < s.size(); ++i) {
    if (s[i] == '\'') inQuote = !inQuote;
    else if (s[i] == ',' && !inQuote) { push(start, i); start = i + 1; }
  }
  push(start, s.size());
  return out;
}

struct Ctx {
  Statement& st;
  const std::vector<Field>& f;
  Diagnostics& d;
};

void fail(Ctx& c, int col, const std::string& msg) {
  c.d.error(c.st.line, col, msg);
  c.st.valid = false;
}

bool arity(Ctx& c, std::size_t lo, std::size_t hi) {
  if (hi == 0 && !c.f.empty()) { fail(c, c.f[0].col, c.st.mnemonic + " takes no operands"); return false; }
  if (c.f.size() < lo) { fail(c, c.st.operandCol, "Missing operand for " + c.st.mnemonic); return false; }
  if (c.f.size() > hi) { fail(c, c.f[hi].col, "Too many operands for " + c.st.mnemonic); return false; }
  return true;
}

int parseRegister(Ctx& c, const Field& f) {
  if (f.text.empty() || f.text.front() != '$') {
    fail(c, f.col, "Register operands must start with '$' (for example, $A)");
    return -1;
  }
  const std::string name = toUpper(std::string_view(f.text).substr(1));
  if (auto r = registerNumber(name)) return *r;
  fail(c, f.col, "Unknown register '" + f.text + "'");
  return -1;
}

bool looksLikeRegisterOperand(const Field& f) {
  return (!f.text.empty() && f.text.front() == '$') ||
         registerNumber(toUpper(f.text)).has_value();
}

const char* registerFormAlias(std::string_view mnemonic) {
  if (mnemonic == "ADD") return "ADDR";
  if (mnemonic == "SUB") return "SUBR";
  if (mnemonic == "MUL") return "MULR";
  if (mnemonic == "DIV") return "DIVR";
  if (mnemonic == "COMP") return "COMPR";
  if (mnemonic == "TIX") return "TIXR";
  return nullptr;
}

ExprPtr parseExprField(Ctx& c, const Field& f) {
  if (!f.text.empty() && f.text.front() == '=') {
    fail(c, f.col, "A literal can only be an instruction operand");
    return nullptr;
  }
  ExprPtr e = parseExpression(f.text, c.st.line, f.col, c.d);
  if (!e) c.st.valid = false;
  return e;
}

bool parseLiteral(Ctx& c, const Field& f, std::vector<byte_t>& out);

// =C'..' / =X'..' as an instruction operand: becomes a reference to a hidden symbol that the
// pool pre-pass of the assembler names and defines. Returns false after reporting.
void parseLiteralOperand(Ctx& c, const Field& f) {
  const std::string body = f.text.substr(1);  // after '='
  const char kind = body.empty() ? '\0' : static_cast<char>(std::toupper(static_cast<unsigned char>(body[0])));
  if (body.size() < 4 || (kind != 'C' && kind != 'X') || body[1] != '\'' || body.back() != '\'') {
    fail(c, f.col, "Malformed literal '" + f.text + "'");
    return;
  }
  std::vector<byte_t> bytes;
  if (!parseLiteral(c, {body, f.col + 1}, bytes)) return;
  std::string text = "=";
  text += kind;
  text += '\'';
  text += kind == 'X' ? toUpper(body.substr(2)) : body.substr(2);
  c.st.literalText = text;
  c.st.literalBytes = std::move(bytes);
  auto node = std::make_shared<ExprNode>();
  node->kind = ExprNode::Kind::Symbol;
  node->name = text;
  node->column = f.col;
  c.st.expr = node;
}

void parseMemoryOperand(Ctx& c) {
  if (!arity(c, 1, 2)) return;
  std::string_view t = c.f[0].text;
  int col = c.f[0].col;
  if (!t.empty() && (t[0] == '#' || t[0] == '@')) {
    c.st.mode = t[0] == '#' ? AddrMode::Immediate : AddrMode::Indirect;
    t.remove_prefix(1);
    ++col;
  }
  if (!t.empty() && t[0] == '=') {
    if (c.st.mode != AddrMode::Simple) fail(c, col - 1, "A literal cannot be immediate or indirect");
    else parseLiteralOperand(c, c.f[0]);
  } else {
    c.st.expr = parseExpression(t, c.st.line, col, c.d);
    if (!c.st.expr) c.st.valid = false;
  }
  if (c.f.size() == 2) {
    const int indexRegister = parseRegister(c, c.f[1]);
    if (indexRegister < 0) return;
    if (toUpper(std::string_view(c.f[1].text).substr(1)) != "X") {
      fail(c, c.f[1].col, "Only $X may be used for indexing");
      return;
    }
    c.st.indexed = true;
    if (c.st.mode != AddrMode::Simple)
      fail(c, c.f[1].col, "Indexed addressing is only valid with simple addressing (not # or @)");
  }
}

// C'text' / X'hex' -> bytes. Returns false (after reporting) when malformed.
bool parseLiteral(Ctx& c, const Field& f, std::vector<byte_t>& out) {
  const std::string& t = f.text;
  const char kind = static_cast<char>(std::toupper(static_cast<unsigned char>(t[0])));
  if (t.size() < 4 || t.back() != '\'') { fail(c, f.col, "Malformed literal '" + t + "'"); return false; }
  const std::string body = t.substr(2, t.size() - 3);
  if (kind == 'C') {
    for (char ch : body) out.push_back(static_cast<byte_t>(ch));
    return true;
  }
  if (body.size() % 2 != 0) { fail(c, f.col, "X'..' literal needs an even number of hex digits"); return false; }
  for (std::size_t i = 0; i < body.size(); i += 2) {
    if (!std::isxdigit(static_cast<unsigned char>(body[i])) || !std::isxdigit(static_cast<unsigned char>(body[i + 1]))) {
      fail(c, f.col, "Invalid hex digit in '" + t + "'");
      return false;
    }
    out.push_back(static_cast<byte_t>(std::stoi(body.substr(i, 2), nullptr, 16)));
  }
  return true;
}

void parseInstructionOperands(Ctx& c) {
  Statement& st = c.st;
  switch (st.inst->schema) {
    case OperandSchema::None:     arity(c, 0, 0); break;
    case OperandSchema::Memory:   parseMemoryOperand(c); break;
    case OperandSchema::Reg:
      if (arity(c, 1, 1)) st.reg1 = parseRegister(c, c.f[0]);
      break;
    case OperandSchema::RegReg:
      if (arity(c, 2, 2)) { st.reg1 = parseRegister(c, c.f[0]); st.reg2 = parseRegister(c, c.f[1]); }
      break;
    case OperandSchema::RegCount:
      if (arity(c, 2, 2)) { st.reg1 = parseRegister(c, c.f[0]); st.expr = parseExprField(c, c.f[1]); }
      break;
    case OperandSchema::Number:
      if (arity(c, 1, 1)) st.expr = parseExprField(c, c.f[0]);
      break;
  }
}

void parseDirectiveOperands(Ctx& c) {
  Statement& st = c.st;
  switch (*st.directive) {
    case DirectiveKind::Nobase:
    case DirectiveKind::Ltorg:
    case DirectiveKind::Csect: arity(c, 0, 0); break;
    case DirectiveKind::Extdef:
    case DirectiveKind::Extref:
      if (!arity(c, 1, c.f.size())) break;
      for (const Field& f : c.f) {
        if (!isIdentifier(f.text)) { fail(c, f.col, "Invalid symbol name '" + f.text + "'"); continue; }
        st.names.push_back({f.text, f.col});
      }
      break;
    case DirectiveKind::End:
    case DirectiveKind::Org:
      if (arity(c, 0, 1) && !c.f.empty()) st.expr = parseExprField(c, c.f[0]);
      break;
    case DirectiveKind::Start:
    case DirectiveKind::Entry:
    case DirectiveKind::Resb:
    case DirectiveKind::Resw:
    case DirectiveKind::Base:
    case DirectiveKind::Equ:
      if (arity(c, 1, 1)) st.expr = parseExprField(c, c.f[0]);
      break;
    case DirectiveKind::Byte:
    case DirectiveKind::Word:
      if (!arity(c, 1, c.f.size())) break;
      for (const Field& f : c.f) {
        DataItem item;
        const bool lit = f.text.size() >= 2 && f.text[1] == '\'' &&
                         std::strchr("CcXx", f.text[0]) != nullptr;
        if (lit) {
          if (*st.directive == DirectiveKind::Word) { fail(c, f.col, "WORD takes numeric expressions, not literals"); continue; }
          item.isLiteral = true;
          if (!parseLiteral(c, f, item.literal)) continue;
        } else {
          item.expr = parseExprField(c, f);
        }
        st.items.push_back(std::move(item));
      }
      break;
  }
}

}  // namespace

std::optional<std::vector<byte_t>> literalBytes(std::string_view text) {
  if (text.size() < 5 || text[0] != '=' || text[2] != '\'' || text.back() != '\'') return std::nullopt;
  const char kind = text[1];
  const std::string_view body = text.substr(3, text.size() - 4);
  std::vector<byte_t> out;
  if (kind == 'C') {
    for (char ch : body) out.push_back(static_cast<byte_t>(ch));
    return out;
  }
  if (kind != 'X' || body.size() % 2 != 0) return std::nullopt;
  for (std::size_t i = 0; i < body.size(); i += 2) {
    if (!std::isxdigit(static_cast<unsigned char>(body[i])) || !std::isxdigit(static_cast<unsigned char>(body[i + 1])))
      return std::nullopt;
    out.push_back(static_cast<byte_t>(std::stoi(std::string(body.substr(i, 2)), nullptr, 16)));
  }
  return out;
}

std::optional<Statement> parseLine(std::string_view line, int lineNo, Diagnostics& diags) {
  while (!line.empty() && (line.back() == '\r' || line.back() == '\n')) line.remove_suffix(1);
  if (!line.empty() && line.front() == '.') return std::nullopt;  // full-line comment

  const std::string_view code = stripComment(line);
  std::size_t pos = 0;
  auto nextField = [&](std::size_t& start) {
    while (pos < code.size() && isSpace(code[pos])) ++pos;
    start = pos;
    while (pos < code.size() && !isSpace(code[pos])) ++pos;
    return code.substr(start, pos - start);
  };
  auto isOpcodeName = [](std::string_view f) {
    const std::string up = toUpper(operationMnemonic(f));
    return findInstruction(up) != nullptr || findDirective(up).has_value();
  };

  Statement st;
  st.line = lineNo;
  st.source = std::string(line);

  std::size_t start = 0;
  std::string_view f1 = nextField(start);
  if (f1.empty()) return std::nullopt;  // blank / comment only
  std::size_t f1Start = start;

  std::string_view mnem = f1;
  std::size_t mnemStart = f1Start;
  // Since stage 4 ENTRY, CSECT, EXTDEF and EXTREF are directives: a program that used one
  // as a label (ENTRY LDA #5) gets a pointed message instead of an operand error.
  bool directiveAsLabel = false;
  if (const std::string up = toUpper(f1); up == "ENTRY" || up == "CSECT" || up == "EXTDEF" || up == "EXTREF") {
    const std::size_t afterF1 = pos;
    std::size_t secondStart = 0;
    const std::string_view second = nextField(secondStart);
    pos = afterF1;
    if (!second.empty() && findInstruction(toUpper(operationMnemonic(second)))) {
      diags.error(lineNo, static_cast<int>(f1Start) + 1, up + " is a directive since stage 4; rename this label");
      directiveAsLabel = true;
    }
  }
  if (directiveAsLabel || !isOpcodeName(f1)) {   // first field is a label
    st.label = std::string(f1);
    st.labelCol = static_cast<int>(f1Start) + 1;
    if (directiveAsLabel) st.valid = false;
    if (!isIdentifier(f1)) {
      diags.error(lineNo, st.labelCol, "Invalid label '" + st.label + "'");
      st.label.clear(); st.valid = false;
    } else if (registerNumber(toUpper(f1))) {
      diags.error(lineNo, st.labelCol, "'" + st.label + "' is a register name and cannot be a label");
      st.label.clear(); st.valid = false;
    }
    mnem = nextField(start);
    mnemStart = start;
    if (mnem.empty()) return st;                 // label-only line
  }

  st.mnemonicCol = static_cast<int>(mnemStart) + 1;
  if (mnem[0] == '+') { st.extended = true; mnem.remove_prefix(1); }
  if (const std::size_t modifier = mnem.find(','); modifier != std::string_view::npos) {
    const std::string_view selector = mnem.substr(modifier + 1);
    const int selectorCol = static_cast<int>(mnemStart) + (st.extended ? 3 : 2) +
                            static_cast<int>(modifier);
    if (selector.size() == 1 &&
        std::tolower(static_cast<unsigned char>(selector.front())) == 'p') {
      st.relativeMode = RelativeMode::PcRelative;
    } else if (selector.size() == 1 &&
               std::tolower(static_cast<unsigned char>(selector.front())) == 'b') {
      st.relativeMode = RelativeMode::BaseRelative;
    } else {
      diags.error(lineNo, selectorCol, "Addressing suffix must be ',p' or ',b'");
      st.valid = false;
    }
    mnem = mnem.substr(0, modifier);
  }
  st.mnemonic = toUpper(mnem);
  st.directive = findDirective(st.mnemonic);
  if (!st.directive) st.inst = findInstruction(st.mnemonic);
  if (!st.directive && !st.inst) {
    diags.error(lineNo, st.mnemonicCol, "Unknown mnemonic '" + std::string(mnem) + "'");
    st.valid = false;
    return st;
  }
  if (st.extended && st.directive) {
    diags.error(lineNo, st.mnemonicCol, "'+' can only be applied to instructions");
    st.valid = false;
  }

  while (pos < code.size() && isSpace(code[pos])) ++pos;
  std::string_view operandText = code.substr(pos);
  while (!operandText.empty() && isSpace(operandText.back())) operandText.remove_suffix(1);
  st.operandCol = static_cast<int>(pos) + 1;

  const std::vector<Field> fields = splitOperands(operandText, st.operandCol);
  if (st.inst && !st.extended && !fields.empty() && looksLikeRegisterOperand(fields[0])) {
    if (const char* alias = registerFormAlias(st.mnemonic))
      st.inst = findInstruction(alias);
  }
  if (st.relativeMode != RelativeMode::Automatic &&
      (!st.inst || st.inst->schema != OperandSchema::Memory)) {
    diags.error(lineNo, st.mnemonicCol,
                "',p' and ',b' are only valid on format-3 memory instructions");
    st.valid = false;
  }
  Ctx ctx{st, fields, diags};
  if (st.inst) parseInstructionOperands(ctx);
  else if (st.directive) parseDirectiveOperands(ctx);
  return st;
}

}  // namespace sicxe
