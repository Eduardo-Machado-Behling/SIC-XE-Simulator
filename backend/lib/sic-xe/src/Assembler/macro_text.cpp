#include "macro_text.hpp"

#include <cctype>
#include <utility>

namespace sicxe::macro_text {
namespace {

bool isWordChar(char c) { return std::isalnum(static_cast<unsigned char>(c)) != 0 || c == '_'; }
bool isIdentifierStart(char c) { return std::isalpha(static_cast<unsigned char>(c)) != 0 || c == '_'; }

// Display form of a marker (spec 4.4): "#i", or "#(d,i)" in a definition with nested definitions.
std::string markerText(const Piece& param, bool nested) {
  return nested ? "#(" + std::to_string(param.level) + "," + std::to_string(param.index) + ")"
                : "#" + std::to_string(param.index);
}

// Actual `index`, or "" past the list: a body that outgrew its re-parsed prototype, an
// error already reported when its definition closed.
const std::string& actualAt(const std::vector<std::string>& actuals, int index) {
  static const std::string none;
  return index >= 0 && static_cast<std::size_t>(index) < actuals.size() ? actuals[static_cast<std::size_t>(index)]
                                                                        : none;
}

// True when `line[i]` is a parameter that the next piece continues without a gap: another
// parameter, or text starting with a word character. Only a "->" in the source produces
// that pair (a matched word always ends at a non-word character), so the display form
// writes the "->" back.
bool joinsNext(const PieceLine& line, std::size_t i) {
  if (line[i].kind != Piece::Kind::Param || i + 1 >= line.size()) return false;
  const Piece& next = line[i + 1];
  return next.kind == Piece::Kind::Param ||
         (next.kind == Piece::Kind::Text && !next.text.empty() && isWordChar(next.text.front()));
}

}  // namespace

// ---- text helpers -------------------------------------------------------------

std::string toUpper(std::string_view s) {
  std::string r(s);
  for (char& c : r) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
  return r;
}

bool isSpace(char c) { return std::isspace(static_cast<unsigned char>(c)) != 0; }

bool isIdentifier(std::string_view s) {
  if (s.empty() || !isIdentifierStart(s[0])) return false;
  for (char c : s)
    if (!isWordChar(c)) return false;
  return true;
}

std::string_view trim(std::string_view s) {
  while (!s.empty() && isSpace(s.front())) s.remove_prefix(1);
  while (!s.empty() && isSpace(s.back())) s.remove_suffix(1);
  return s;
}

std::string_view withoutCr(std::string_view line) {
  if (!line.empty() && line.back() == '\r') line.remove_suffix(1);
  return line;
}

std::string_view operationMnemonic(std::string_view op) {
  if (!op.empty() && op.front() == '+') op.remove_prefix(1);
  return op.substr(0, op.find(','));
}

std::string_view codeOf(std::string_view line) {
  if (!line.empty() && line.front() == '.') return {};
  bool inQuote = false;
  for (std::size_t i = 0; i < line.size(); ++i) {
    if (line[i] == '\'') inQuote = !inQuote;
    else if (line[i] == ';' && !inQuote) return line.substr(0, i);
  }
  return line;
}

Token nextToken(std::string_view s, std::size_t& pos) {
  while (pos < s.size() && isSpace(s[pos])) ++pos;
  const std::size_t start = pos;
  while (pos < s.size() && !isSpace(s[pos])) ++pos;
  return {s.substr(start, pos - start), start};
}

std::vector<Token> splitList(std::string_view list) {
  std::vector<Token> items;
  if (list.empty()) return items;
  auto add = [&](std::size_t begin, std::size_t end) {
    while (begin < end && isSpace(list[begin])) ++begin;
    items.push_back({trim(list.substr(begin, end - begin)), begin});
  };
  bool inQuote = false;
  std::size_t start = 0;
  for (std::size_t i = 0; i < list.size(); ++i) {
    if (list[i] == '\'') inQuote = !inQuote;
    else if (list[i] == ',' && !inQuote) { add(start, i); start = i + 1; }
  }
  add(start, list.size());
  return items;
}

// ---- stored body ----------------------------------------------------------------

PieceLine textLine(std::string_view text) { return {{Piece::Kind::Text, std::string(text)}}; }

std::string displayForm(const PieceLine& line, bool nested) {
  std::string out;
  for (std::size_t k = 0; k < line.size(); ++k) {
    const Piece& p = line[k];
    switch (p.kind) {
      case Piece::Kind::Text: out += p.text; break;
      case Piece::Kind::Param:
        out += markerText(p, nested);
        if (joinsNext(line, k)) out += "->";
        break;
      case Piece::Kind::Serial: out += ".SER"; break;
    }
  }
  return out;
}

PieceLine substitute(const PieceLine& line, const std::vector<std::string>& actuals) {
  PieceLine out;
  for (const Piece& p : line) {
    if (p.kind != Piece::Kind::Param)
      out.push_back(p);
    else if (p.level == 1)
      out.push_back({Piece::Kind::Text, actualAt(actuals, p.index)});
    else
      out.push_back({Piece::Kind::Param, {}, p.level - 1, p.index});
  }
  return out;
}

std::size_t substitutedLength(const PieceLine& line, const std::vector<std::string>& actuals,
                              std::size_t serialLength) {
  std::size_t length = 0;
  for (const Piece& p : line) {
    switch (p.kind) {
      case Piece::Kind::Text: length += p.text.size(); break;
      case Piece::Kind::Param:
        length += p.level == 1 ? actualAt(actuals, p.index).size()
                               : markerText({Piece::Kind::Param, {}, p.level - 1, p.index}, true).size();
        break;
      case Piece::Kind::Serial: length += serialLength; break;
    }
  }
  return length;
}

std::string serialText(int serial) {
  std::string digits = std::to_string(serial);
  if (digits.size() < 3) digits.insert(0, 3 - digits.size(), '0');
  return digits;
}

std::string outputText(const PieceLine& line, int serial) {
  std::string out;
  for (std::size_t k = 0; k < line.size(); ++k) {
    const Piece& p = line[k];
    switch (p.kind) {
      case Piece::Kind::Text: out += p.text; break;
      case Piece::Kind::Param:
        out += markerText(p, true);
        if (joinsNext(line, k)) out += "->";
        break;
      case Piece::Kind::Serial: out += serialText(serial); break;
    }
  }
  return out;
}

PieceLine toPieces(std::string_view line, const FormalLookup& lookup) {
  PieceLine out;
  std::string text;
  auto flushText = [&] {
    if (!text.empty()) out.push_back({Piece::Kind::Text, std::move(text)});
    text.clear();
  };
  auto wordEnd = [&](std::size_t i, std::size_t end) {
    while (i < end && isWordChar(line[i])) ++i;
    return i;
  };
  const std::size_t codeEnd = codeOf(line).size();
  // Beck's "->" right after a parameter joins it to the text that follows; it makes no text.
  auto skipJoin = [&](std::size_t& at) {
    if (at + 1 < codeEnd && line[at] == '-' && line[at + 1] == '>') at += 2;
  };
  bool inQuote = false;
  std::size_t i = 0;
  while (i < codeEnd) {
    const char c = line[i];
    if (c == '\'') inQuote = !inQuote;
    if (inQuote || c == '\'' || (!isWordChar(c) && c != '.')) {
      text += c;
      ++i;
      continue;
    }
    if (c == '.') {
      if (i + 1 >= codeEnd || !isIdentifierStart(line[i + 1])) {
        text += c;
        ++i;
        continue;
      }
      const std::size_t end = wordEnd(i + 1, codeEnd);
      const std::string_view word = line.substr(i + 1, end - i - 1);
      if (toUpper(word) == "SER") {
        flushText();
        out.push_back({Piece::Kind::Serial, {}, 0, 0});
      } else if (auto param = lookup(word, i + 1)) {
        flushText();
        out.push_back(*param);
        i = end;
        skipJoin(i);
        continue;
      } else {
        text += line.substr(i, end - i);
      }
      i = end;
      continue;
    }
    const std::size_t end = wordEnd(i, codeEnd);
    const std::string_view word = line.substr(i, end - i);
    const char first = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
    const bool literalPrefix = word.size() == 1 && (first == 'C' || first == 'X') &&
                               end < codeEnd && line[end] == '\'';
    const bool registerName = i > 0 && line[i - 1] == '$';
    std::optional<Piece> param;
    if (isIdentifierStart(c) && !literalPrefix && !registerName) param = lookup(word, i);
    if (param) {
      flushText();
      out.push_back(*param);
      i = end;
      skipJoin(i);
    } else {
      text += word;
      i = end;
    }
  }
  text += line.substr(codeEnd);  // the comment, as written
  flushText();
  return out;
}

// ---- prototype ------------------------------------------------------------------

Prototype parsePrototype(std::string_view code) {
  Prototype p;
  std::size_t pos = 0;
  const Token t1 = nextToken(code, pos);
  const Token t2 = nextToken(code, pos);
  const Token afterT2 = nextToken(code, pos);
  std::size_t formalsAt = t2.offset;
  p.name = std::string(t1.text);
  p.nameOffset = t1.offset;
  if (!t2.text.empty() && t2.text.find_first_of(",=") == std::string_view::npos &&
      !afterT2.text.empty() && afterT2.text.front() != ',') {
    p.label = std::string(t1.text);
    p.labelOffset = t1.offset;
    p.name = std::string(t2.text);
    p.nameOffset = t2.offset;
    formalsAt = afterT2.offset;
  }
  if (t2.text.empty()) return p;

  // Formals: "X" is positional, "X=" / "X=default" a keyword.
  for (const Token& item : splitList(code.substr(formalsAt))) {
    PrototypeFormal f;
    f.offset = formalsAt + item.offset;
    const std::size_t eq = item.text.find('=');
    f.name = std::string(trim(item.text.substr(0, eq)));
    if (eq != std::string_view::npos) f.defaultValue = std::string(trim(item.text.substr(eq + 1)));
    p.formals.push_back(std::move(f));
  }
  return p;
}

}  // namespace sicxe::macro_text
