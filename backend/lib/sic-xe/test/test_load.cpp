// Dependency-free test runner for SICXE::load_file (same pattern as test_assembler.cpp).
// The project API only accepts JSON, so a source that is not UTF-8 can reach load_file
// only from here.
#include <algorithm>
#include <cstdint>
#include <map>
#include <cstdio>
#include <functional>
#include <exception>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

#include "MacroReportJson.hpp"
#include "SICXE.hpp"
#include "DecodedInstruction.hpp"
#include "IInstruction.hpp"
#include "InstructionSet.hpp"
#include "InstructionTable.hpp"
#include "architecture/ExecutionContext.hpp"
#include "essentials/Word.hpp"
#include "architecture/events/EventManager.hpp"
#include "memory/Memory.hpp"
#include "memory/Registers.hpp"

static int g_failures = 0, g_checks = 0;
#define CHECK(cond)                                                              \
  do {                                                                           \
    ++g_checks;                                                                  \
    if (!(cond)) { ++g_failures; std::printf("  FAIL %s:%d  %s\n", __FILE__, __LINE__, #cond); } \
  } while (0)

#define TEST(name) static void name(); static Registrar r_##name(#name, name); static void name()
struct Registrar { Registrar(const char* n, void (*f)()); };
static std::vector<std::pair<const char*, void (*)()>>& registry() { static std::vector<std::pair<const char*, void (*)()>> r; return r; }
Registrar::Registrar(const char* n, void (*f)()) { registry().push_back({n, f}); }

// One SICXE wired like Simulator::load_project wires the architecture DLL.
struct Machine {
  Memory memory;
  Registers registers;
  architecture::events::EventManager events{memory, registers};
  MemoryAccessor memoryAccessor = memory.getAccessor(events);
  RegisterAccessor registerAccessor = registers.getAccessor(events);
  SICXE arch{memoryAccessor, registerAccessor, events};

  Machine() {
    memory.resize(arch.info().memory.address_space_size);
    for (const auto& r : arch.info().registers) registers.allocate(r.id, r.name, r.width);
  }
};

// Serializes like the WebSocket server: nlohmann's strict dump() throws on invalid UTF-8.
static bool dumps(const nlohmann::json& value) {
  try {
    (void)value.dump();
    return true;
  } catch (const nlohmann::json::exception& e) {
    std::printf("  (dump: %s)\n", e.what());
    return false;
  }
}

static bool contains(const std::string& text, const std::string& part) {
  return text.find(part) != std::string::npos;
}

static const std::string REPLACEMENT = "\xEF\xBF\xBD";  // U+FFFD

// ---------------------------------------------------------------------------
TEST(latin1_comment_still_reports_macros) {
  // "caf\xE9" is Latin-1: 0xE9 alone is not UTF-8. "caf\xC3\xA9" is UTF-8 and must survive.
  std::string source =
      "        MCDEFN\n"
      "        CARREGA X            ; caf\xE9\n"
      ". caf\xE9 no corpo\n"
      "        LDA X\n"
      "        MCEND\n"
      "PROG    START 0              ; caf\xC3\xA9\n"
      "        CARREGA VALOR        ; caf\xE9\n"
      "        HALT\n"
      "VALOR   WORD 5\n"
      "        END PROG\n";
  Machine m;
  bool loaded = true;
  try {
    m.arch.load_file(source);
  } catch (const std::exception& e) {
    loaded = false;
    std::printf("  (load: %s)\n", e.what());
  }
  CHECK(loaded);

  const nlohmann::json events = m.events.events_since(0);
  CHECK(dumps(events));
  const nlohmann::json* report = nullptr;
  for (const auto& event : events)
    if (event["type"] == "MacrosExpanded") report = &event["details"];
  CHECK(report != nullptr);
  if (report == nullptr) return;

  const std::string text = (*report)["text"].get<std::string>();
  CHECK(contains(text, ". caf" + REPLACEMENT + " no corpo"));
  CHECK(contains(text, "; caf\xC3\xA9"));
  CHECK(contains((*report)["expansions"][0]["callText"].get<std::string>(), "; caf" + REPLACEMENT));
  CHECK(contains((*report)["definitions"][0]["body"][1]["text"].get<std::string>(), "caf" + REPLACEMENT));
}

TEST(macro_report_replaces_invalid_utf8) {
  sicxe::MacroResult r;
  // Latin-1, valid 2- and 4-byte sequences, a UTF-16 surrogate (ED A0 80), a cut sequence.
  r.text = "a\xE9 b\xC3\xA9 c\xF0\x9F\x98\x80 d\xED\xA0\x80 e\xE2\x82";
  const nlohmann::json report = sicxe::macroReportJson(r);
  CHECK(dumps(report));
  const std::string R = REPLACEMENT;
  CHECK(report["text"] == "a" + R + " b\xC3\xA9 c\xF0\x9F\x98\x80 d" + R + R + R + " e" + R);
}

// One LDA per addressing mode: the word stored at the expected target address must reach A.
TEST(lda_addressing_modes) {
  struct Case {
    const char* name;
    std::uint32_t at;          // address of the instruction
    std::vector<byte_t> code;  // the LDA bytes
    std::uint32_t x, b;        // index and base registers
    std::uint32_t target;      // where the operand lives (0 for immediate)
  };
  const std::vector<Case> cases = {
      {"pc-relative, negative", 0x100, {0x03, 0x2F, 0xF0}, 0, 0, 0x0F3},  // 0x103 - 16
      {"base-relative", 0x000, {0x03, 0x40, 0x10}, 0, 0x2000, 0x2010},
      {"direct, indexed", 0x000, {0x03, 0x80, 0x20}, 5, 0, 0x025},
      {"format 4", 0x000, {0x03, 0x10, 0x12, 0x34}, 0, 0, 0x1234},
      {"indirect", 0x000, {0x02, 0x00, 0x40}, 0, 0, 0x300},              // word at 0x40 -> 0x300
      {"sic", 0x000, {0x00, 0x10, 0x30}, 0, 0, 0x1030},                  // 0x10 is address, not e
      {"sic, indexed", 0x000, {0x00, 0x90, 0x30}, 3, 0, 0x1033},
  };
  const std::vector<byte_t> value = {0x12, 0x34, 0x56};

  for (const auto& c : cases) {
    Machine m;
    m.memory.write(c.at, c.code);
    m.memory.write(c.target, value);
    if (c.target == 0x300) m.memory.write(0x40, {0x00, 0x03, 0x00});
    m.registerAccessor.write("PC", Word(c.at).to_bytes());
    m.registerAccessor.write("X", Word(c.x).to_bytes());
    m.registerAccessor.write("B", Word(c.b).to_bytes());
    m.arch.step(1);
    const std::uint32_t a = Word::from_bytes(m.registerAccessor.read("A")).as_unsigned();
    if (a != 0x123456) std::printf("  (%s: A = 0x%06X)\n", c.name, a);
    CHECK(a == 0x123456);
  }

  Machine m;  // immediate: the operand is the displacement itself
  m.memory.write(0, {0x01, 0x00, 0x2A});
  m.arch.step(1);
  CHECK(Word::from_bytes(m.registerAccessor.read("A")).as_unsigned() == 42);
}

// The table's `executable` column must match the CPU: every row the CPU binds runs, or
// throws "not implemented" exactly when the table says it is not executable.
TEST(instruction_table_matches_cpu) {
  Machine m;
  InstructionSet set;
  ExecutionContext context{m.registerAccessor, m.memoryAccessor};
  int bound = 0;
  for (const InstructionSpec& row : kInstructionTable) {
    const InstructionData* data = set.findByMnemonic(std::string(row.mnemonic));
    if (data == nullptr) {
      if (row.executable) std::printf("  (%s: executable but not bound)\n", std::string(row.mnemonic).c_str());
      CHECK(!row.executable);
      continue;
    }
    ++bound;
    CHECK(data->description.opcode == row.opcode);
    Operands operand = NoneOperand{};
    switch (row.operand_type) {
      case OperandType::Value:
        operand = hasFlag(row.flags, InstructionFlags::Floating) ? Operands{FloatOperand{}} : Operands{ValueOperand{}};
        break;
      case OperandType::Address: operand = AddressOperand{}; break;
      case OperandType::Register: operand = RegisterOperand{}; break;
      case OperandType::RegisterRegister: operand = RegistersOperand{}; break;
      case OperandType::RegisterImmediate: operand = RegisterValueOperand{}; break;
      case OperandType::None: break;
    }
    bool unimplemented = false;
    try {
      std::visit([&](auto&& value) { data->implementation->execute(context, value); }, operand);
    } catch (const UnimplementedInstruction&) {
      unimplemented = true;
    } catch (...) {
      // Any other failure (a division by zero, say) still means the body exists.
    }
    if (unimplemented == row.executable)
      std::printf("  (%s: table says executable=%d)\n", std::string(row.mnemonic).c_str(), row.executable);
    CHECK(unimplemented != row.executable);
  }
  CHECK(bound == 60);  // every row (SVC too, since interrupts)
}

// ---------------------------------------------------------------------------
// Several files: load_files links them and loads the result at an address.
static std::string memoryHex(Machine& m, std::size_t address, std::size_t count) {
  std::vector<byte_t> bytes;
  m.memoryAccessor.read(address, count, bytes);
  std::string out;
  char buf[4];
  for (byte_t b : bytes) { std::snprintf(buf, sizeof buf, "%02X", b); out += buf; }
  return out;
}

static const char* MAIN_SOURCE =
    "PROG    ENTRY 0\n"
    "        EXTREF SUBB\n"
    "LIM     EQU 7\n"
    "        RSUB\n"
    "INICIO +JSUB SUBB\n"
    "        HALT\n"
    "        END INICIO\n";
static const char* SUB_SOURCE = "SUBB    START 0\n        RSUB\n        END\n";

static std::vector<SourceFile> twoFiles() { return {{"main.asm", MAIN_SOURCE}, {"sub.asm", SUB_SOURCE}}; }

static const nlohmann::json* firstEvent(const nlohmann::json& events, const char* type) {
  for (const auto& event : events) if (event["type"] == type) return &event;
  return nullptr;
}

TEST(single_file_load_is_unchanged) {
  const std::string source = "PROG START 0x100\n LDA #5\n STA RESULT\n HALT\nRESULT RESW 1\n END PROG\n";
  const std::string wantBytes = "010005" "0F2001" "FC";  // by Beck's encoding rules; RESULT is at 0x107
  for (int api = 0; api < 2; ++api) {
    Machine m;
    std::string content = source;
    if (api == 0) m.arch.load_file(content);
    else m.arch.load_files({{"main.asm", source}}, 0);
    CHECK(memoryHex(m, 0x100, 7) == wantBytes);
    CHECK(Word::from_bytes(m.registerAccessor.read("PC")).as_unsigned() == 0x100);
    const nlohmann::json events = m.events.events_since(0);
    const nlohmann::json* macros = firstEvent(events, "MacrosExpanded");
    CHECK(macros != nullptr && (*macros)["details"]["text"] == source);
    CHECK(firstEvent(events, "ProgramLinked") != nullptr);
    CHECK(firstEvent(events, "ProgramAssembled") != nullptr);
  }
}

TEST(two_files_load_at_address) {
  Machine m;
  m.arch.load_files(twoFiles(), 0x1000);
  // RSUB at 0, INICIO +JSUB at 3 (field at 4), HALT at 7; SUBB sits after it at 8.
  CHECK(Word::from_bytes(m.registerAccessor.read("PC")).as_unsigned() == 0x1003);
  CHECK(memoryHex(m, 0x1003, 4) == "4B101008");  // the address of SUBB: 0x1000 + 8
  CHECK(memoryHex(m, 0x1008, 3) == "4F0000");
  const nlohmann::json events = m.events.events_since(0);
  int macros = 0;
  for (const auto& event : events) if (event["type"] == "MacrosExpanded") ++macros;
  CHECK(macros == 2);
  const nlohmann::json* linked = firstEvent(events, "ProgramLinked");
  CHECK(linked != nullptr);
  if (!linked) return;
  CHECK((*linked)["details"]["objects"].size() == 2 && (*linked)["details"]["objects"][1]["source"] == "sub.asm");
  CHECK((*linked)["details"]["loadAddress"] == 0x1000);
  CHECK((*linked)["details"]["out"]["name"] == "PROG");
  CHECK((*linked)["details"]["estab"].size() == 2);  // the two sections; nothing is EXTDEF'd
}

TEST(symbols_are_relocated_and_constants_are_not) {
  Machine m;
  m.arch.load_files(twoFiles(), 0x1000);
  const nlohmann::json events = m.events.events_since(0);
  const nlohmann::json* assembled = firstEvent(events, "ProgramAssembled");
  CHECK(assembled != nullptr);
  if (!assembled) return;
  int found = 0;
  for (const auto& symbol : (*assembled)["details"]["symbols"]) {
    if (symbol["name"] == "INICIO") { CHECK(symbol["value"] == 0x1003 && symbol["section"] == "PROG" && symbol["file"] == "main.asm"); ++found; }
    if (symbol["name"] == "LIM") { CHECK(symbol["value"] == 7); ++found; }
    if (symbol["name"] == "SUBB") { CHECK(symbol["value"] == 0x1008 && symbol["file"] == "sub.asm"); ++found; }
  }
  CHECK(found == 3);
}

TEST(reset_after_relocated_load) {
  Machine m;
  m.arch.load_files(twoFiles(), 0x1000);
  m.registerAccessor.write("PC", Word(0x2000).to_bytes());
  m.arch.reset();
  CHECK(Word::from_bytes(m.registerAccessor.read("PC")).as_unsigned() == 0x1003);
}

TEST(fetch_reports_source_file) {
  Machine m;
  m.arch.load_files(twoFiles(), 0x1000);
  m.arch.step(1);  // +JSUB SUBB: PC moves into sub.asm
  const nlohmann::json events = m.events.events_since(0);
  const nlohmann::json* last = nullptr;
  for (const auto& event : events) if (event["type"] == "InstructionFetched" && event.contains("preview")) last = &event;
  CHECK(last != nullptr);
  if (!last) return;
  CHECK((*last)["address"] == 0x1008 && (*last)["source_file"] == "sub.asm" && (*last)["source_line"] == 2);
}

TEST(link_error_leaves_memory_untouched) {
  Machine m;
  std::string message;
  try {
    m.arch.load_files({{"main.asm", "PROG ENTRY 0\n EXTREF NOWHERE\n +JSUB NOWHERE\n END\n"}, {"sub.asm", SUB_SOURCE}}, 0x1000);
  } catch (const std::exception& e) { message = e.what(); }
  CHECK(contains(message, "main.asm:3") && contains(message, "undefined external symbol NOWHERE"));
  CHECK(memoryHex(m, 0x1000, 8) == "0000000000000000");
  const nlohmann::json events = m.events.events_since(0);
  CHECK(firstEvent(events, "ProgramLinked") != nullptr);  // what was built still reaches the editor
}

TEST(hex_dump_cannot_be_linked) {
  Machine m;
  std::string message;
  try { m.arch.load_files({{"main.asm", MAIN_SOURCE}, {"dump.hex", ";hex\n4F0000\n"}}, 0); }
  catch (const std::exception& e) { message = e.what(); }
  CHECK(contains(message, "a hex dump cannot be linked"));
}


static int countEvents(const nlohmann::json& events, const char* type) {
  int n = 0;
  for (const auto& event : events) if (event["type"] == type) ++n;
  return n;
}

// ---------------------------------------------------------------------------
// step(count): a batch of instructions that stops after HALT.
TEST(step_count_stops_at_halt) {
  Machine m;
  std::string src = "PROG START 0\n LDA #1\n ADD #2\n HALT\n END PROG\n";
  m.arch.load_file(src);
  const std::size_t from = m.events.size();
  CHECK(m.arch.step(10) == 3);                       // LDA, ADD, HALT, then stops
  const nlohmann::json ev = m.events.events_since(from);
  CHECK(countEvents(ev, "ProgramHalted") == 1);
  CHECK(Word::from_bytes(m.registerAccessor.read("A")).as_unsigned() == 3);
  const std::size_t after = m.events.size();
  CHECK(m.arch.step(5) == 0);                        // halted: nothing runs, no events
  CHECK(m.events.size() == after);
}

TEST(step_count_runs_exactly_n) {
  Machine m;
  std::string src = "PROG START 0\nLOOP J LOOP\n END PROG\n";
  m.arch.load_file(src);
  CHECK(m.arch.step(250) == 250);
}


// ---------------------------------------------------------------------------
// Devices F1 (input) and 05 (output).
static std::vector<int> bytesWritten(const nlohmann::json& events, int device) {
  std::vector<int> bytes;
  for (const auto& event : events)
    if (event["type"] == "DeviceWrite" && event["device"] == device) bytes.push_back(event["byte"].get<int>());
  return bytes;
}

// echo: reads F1 until X'00', writes each byte to 05, then HALT
static const char* ECHO =
  "ECHO START 0\nLOOP TD IN\n JEQ LOOP\n RD IN\n COMP #0\n JEQ DONE\n"
  " WD OUT\n J LOOP\nDONE HALT\nIN BYTE X'F1'\nOUT BYTE X'05'\n END ECHO\n";

TEST(rd_without_input_waits_without_executing) {
  Machine m; std::string s = ECHO; m.arch.load_file(s);
  m.arch.step(2);                                    // TD, JEQ (ready, so it falls through)
  const auto pc = Word::from_bytes(m.registerAccessor.read("PC")).as_unsigned();
  const std::size_t from = m.events.size();
  CHECK(m.arch.step(100) == 0);                      // RD with an empty F1: stops
  const nlohmann::json ev = m.events.events_since(from);
  CHECK(countEvents(ev, "InputRequested") == 1);
  CHECK(countEvents(ev, "InstructionExecuted") == 0);
  CHECK(Word::from_bytes(m.registerAccessor.read("PC")).as_unsigned() == pc);
}

TEST(echo_writes_input_to_device_05) {
  Machine m; std::string s = ECHO; m.arch.load_file(s);
  m.arch.provide_input({'O', 'K', 0x00});
  const std::size_t from = m.events.size();
  m.arch.step(1000);
  const nlohmann::json ev = m.events.events_since(from);
  CHECK(bytesWritten(ev, 0x05) == (std::vector<int>{'O', 'K'}));
  CHECK(countEvents(ev, "ProgramHalted") == 1);
}

TEST(unknown_device_is_an_error) {
  Machine m; std::string s = "P START 0\n WD D\nD BYTE X'07'\n END P\n"; m.arch.load_file(s);
  bool threw = false;
  try { m.arch.step(1); } catch (const std::runtime_error& e) { threw = contains(e.what(), "device 07 is not connected"); }
  CHECK(threw);
}

TEST(reset_discards_pending_input) {
  Machine m; std::string s = ECHO; m.arch.load_file(s);
  m.arch.provide_input({'X', 0x00});
  m.arch.reset();
  m.arch.step(2);
  CHECK(m.arch.step(100) == 0);                      // waits again: the queue was emptied
}

// TD, RD and WD on the wrong device: RD on 05 and WD on F1 are errors, and so is TD elsewhere.
TEST(device_direction_is_checked) {
  const char* programs[] = {
    "P START 0\n RD D\nD BYTE X'05'\n END P\n",
    "P START 0\n WD D\nD BYTE X'F1'\n END P\n",
    "P START 0\n TD D\nD BYTE X'AB'\n END P\n",
  };
  const char* wanted[] = {"device 05 is not connected", "device F1 is not connected", "device AB is not connected"};
  for (int i = 0; i < 3; ++i) {
    Machine m; std::string s = programs[i]; m.arch.load_file(s);
    m.arch.provide_input({'A', 0x00});
    std::string message;
    try { m.arch.step(1); } catch (const std::runtime_error& e) { message = e.what(); }
    CHECK(contains(message, wanted[i]));
  }
}

// RD keeps the two upper bytes of A, and WD sends only the rightmost one.
TEST(rd_and_wd_use_the_rightmost_byte_of_a) {
  Machine m;
  std::string s = "P START 0\n +LDA #4660\n RD IN\n WD OUT\n HALT\nIN BYTE X'F1'\nOUT BYTE X'05'\n END P\n";  // 0x001234
  m.arch.load_file(s);
  m.arch.provide_input({0xE7, 0x00});
  const std::size_t from = m.events.size();
  m.arch.step(10);
  CHECK(Word::from_bytes(m.registerAccessor.read("A")).as_unsigned() == 0x0012E7);
  CHECK(bytesWritten(m.events.events_since(from), 0x05) == std::vector<int>{0xE7});
}

// ---------------------------------------------------------------------------
// Attachable devices: a latch holds the last byte set (RD never waits), a clock reads 0.
static std::string errorOf(const std::function<void()>& action) {
  try { action(); } catch (const std::runtime_error& e) { return e.what(); }
  return "";
}

TEST(latch_rd_returns_the_latest_value_without_waiting) {
  Machine m;
  std::string s = "P START 0\n LDA #0\n TD PAD\n RD PAD\n HALT\nPAD BYTE X'10'\n END P\n";
  m.arch.load_file(s);
  m.arch.attach_device(0x10, "latch");
  m.arch.set_device(0x10, 0xA5);
  const std::size_t from = m.events.size();
  CHECK(m.arch.step(10) == 4);
  CHECK(countEvents(m.events.events_since(from), "InputRequested") == 0);
  CHECK(Word::from_bytes(m.registerAccessor.read("A")).as_unsigned() == 0xA5);
}

TEST(latch_td_is_ready_and_wd_stores_the_rightmost_byte) {
  Machine m;
  std::string s = "P START 0\n +LDA #4660\n WD PAD\n HALT\nPAD BYTE X'10'\n END P\n";  // 0x001234
  m.arch.load_file(s);
  m.arch.attach_device(0x10, "latch");
  m.arch.step(10);
  const auto devices = m.arch.attached_devices();
  CHECK(devices.size() == 1);
  if (devices.size() == 1) CHECK(devices[0].device == 0x10 && devices[0].kind == "latch" && devices[0].value == 0x34);
}

TEST(clock_reads_zero_is_ready_and_ignores_writes) {
  Machine m;
  std::string s = "P START 0\n LDA #7\n RD CLK\n WD CLK\n HALT\nCLK BYTE X'20'\n END P\n";
  m.arch.load_file(s);
  m.arch.attach_device(0x20, "clock");
  m.arch.step(10);
  CHECK(Word::from_bytes(m.registerAccessor.read("A")).as_unsigned() == 0);   // RD loaded 0 into the rightmost byte
  const auto devices = m.arch.attached_devices();
  CHECK(devices.size() == 1 && devices[0].kind == "clock" && devices[0].value == 0);
}

TEST(unattached_device_keeps_its_error_and_detach_restores_it) {
  Machine m;
  std::string s = "P START 0\n RD PAD\nPAD BYTE X'10'\n END P\n";
  m.arch.load_file(s);
  CHECK(contains(errorOf([&] { m.arch.step(1); }), "device 10 is not connected"));
  m.arch.attach_device(0x10, "latch");
  m.arch.detach_device(0x10);
  m.arch.reset();  // the failed RD advanced PC
  CHECK(contains(errorOf([&] { m.arch.step(1); }), "device 10 is not connected"));
}

TEST(device_commands_report_their_errors) {
  Machine m;
  CHECK(errorOf([&] { m.arch.attach_device(0xF1, "latch"); }) == "device F1 and 05 are reserved for the terminal");
  CHECK(errorOf([&] { m.arch.attach_device(0x05, "clock"); }) == "device F1 and 05 are reserved for the terminal");
  CHECK(errorOf([&] { m.arch.attach_device(0x2a, "joystick"); }) == "device 2A cannot be attached as joystick");
  m.arch.attach_device(0x2a, "latch");
  CHECK(errorOf([&] { m.arch.attach_device(0x2A, "clock"); }) == "device 2A is already attached");
  CHECK(errorOf([&] { m.arch.detach_device(0x30); }) == "device 30 is not attached");
  CHECK(errorOf([&] { m.arch.set_device(0x30, 1); }) == "device 30 is not attached");
  m.arch.attach_device(0x30, "clock");
  CHECK(errorOf([&] { m.arch.set_device(0x30, 1); }) == "device 30 is a clock and has no value to set");
}

TEST(load_and_clear_detach_devices_but_reset_keeps_them) {
  Machine m;
  std::string s = "P START 0\n HALT\n END P\n";
  m.arch.load_file(s);
  m.arch.attach_device(0x10, "latch");
  m.arch.set_device(0x10, 9);
  m.arch.reset();
  CHECK(m.arch.attached_devices().size() == 1);
  std::string again = "P START 0\n HALT\n END P\n";
  m.arch.load_file(again);
  CHECK(m.arch.attached_devices().empty());
  m.arch.attach_device(0x10, "latch");
  m.arch.clear();
  CHECK(m.arch.attached_devices().empty());
}

// Step back: undo one completed instruction, with its registers, memory, HALT and input.
// Steps back one instruction the way Simulator::step_back does; returns the inverse writes.
static nlohmann::json stepBack(Machine& m, std::size_t floor, bool& ok) {
  nlohmann::json writes = nlohmann::json::array();
  ok = m.events.undo_instruction(floor, writes);
  if (ok) m.arch.instruction_undone();
  return writes;
}

static std::uint32_t reg(Machine& m, const char* name) {
  return Word::from_bytes(m.registerAccessor.read(name)).as_unsigned();
}

TEST(step_back_restores_registers_and_memory) {
  Machine m;
  std::string src = "PROG START 0\n LDA #5\n STA VAL\n HALT\nVAL WORD 7\n END PROG\n";
  m.arch.load_file(src);
  const std::size_t floor = m.events.cursor();
  m.arch.step(2);
  CHECK(memoryHex(m, 7, 3) == "000005");

  bool ok = false;
  const nlohmann::json writes = stepBack(m, floor, ok);
  CHECK(ok);
  CHECK(memoryHex(m, 7, 3) == "000007");
  CHECK(reg(m, "A") == 5);
  bool restored = false;
  for (const auto& w : writes)
    if (w["type"] == "MemoryWrite" && w["value"] == nlohmann::json::array({0, 0, 7})) restored = true;
  CHECK(restored);

  stepBack(m, floor, ok);
  CHECK(ok);
  CHECK(reg(m, "A") == 0);
  CHECK(reg(m, "PC") == 0);

  const std::size_t size = m.events.size();
  stepBack(m, floor, ok);
  CHECK(!ok);
  CHECK(m.events.size() == size);
}

TEST(step_back_from_halt_runs_halt_again) {
  Machine m;
  std::string src = "PROG START 0\n LDA #5\n STA VAL\n HALT\nVAL WORD 7\n END PROG\n";
  m.arch.load_file(src);
  const std::size_t floor = m.events.cursor();
  CHECK(m.arch.step(10) == 3);
  bool ok = false;
  stepBack(m, floor, ok);
  CHECK(ok);
  const std::size_t before = m.events.size();
  CHECK(m.arch.step(10) == 1);
  CHECK(countEvents(m.events.events_since(before), "ProgramHalted") == 1);
}

TEST(step_back_jump_restores_original_pc) {
  Machine m;
  std::string src = "PROG START 0\n J FAR\n RESW 1\nFAR HALT\n END PROG\n";
  m.arch.load_file(src);
  const std::size_t floor = m.events.cursor();
  m.arch.step(1);
  CHECK(reg(m, "PC") == 6);
  bool ok = false;
  stepBack(m, floor, ok);
  CHECK(ok);
  CHECK(reg(m, "PC") == 0);
}

TEST(step_back_over_rd_puts_input_back) {
  Machine m; std::string s = ECHO; m.arch.load_file(s);
  const std::size_t floor = m.events.cursor();
  m.arch.provide_input({'A', 'B', 0x00});
  CHECK(m.arch.step(6) == 6);                        // TD, JEQ, RD, COMP, JEQ, WD
  bool ok = false;
  for (int i = 0; i < 4; ++i) { stepBack(m, floor, ok); CHECK(ok); }   // WD, JEQ, COMP, RD
  const std::size_t before = m.events.size();
  CHECK(m.arch.step(1) == 1);                        // RD again
  CHECK((reg(m, "A") & 0xFF) == 'A');                // the same byte, not 'B'
  m.arch.step(3);                                    // COMP, JEQ, WD
  CHECK(bytesWritten(m.events.events_since(before), 0x05) == std::vector<int>{'A'});
}

TEST(step_back_at_floor_after_reset) {
  Machine m;
  std::string src = "PROG START 0\n LDA #5\n STA VAL\n HALT\nVAL WORD 7\n END PROG\n";
  m.arch.load_file(src);
  m.arch.step(2);
  m.arch.reset();
  const std::size_t floor = m.events.cursor();
  bool ok = true;
  stepBack(m, floor, ok);
  CHECK(!ok);
}

TEST(step_back_over_a_waiting_rd_undoes_the_instruction_before_it) {
  Machine m; std::string s = ECHO; m.arch.load_file(s);
  const std::size_t floor = m.events.cursor();
  CHECK(m.arch.step(100) == 2);                      // TD, JEQ, then RD waits
  bool ok = false;
  stepBack(m, floor, ok);
  CHECK(ok);
  CHECK(reg(m, "PC") == 3);                          // back on the JEQ
  CHECK(m.arch.step(1) == 1);
}

// ---------------------------------------------------------------------------
// Breakpoints: a source line resolves to an address; a batch stops right before it.
static const char* BP_PROGRAM =
  "PROG START 0\n LDA #1\n ADD #2\n ADD #3\n HALT\n END PROG\n";   // lines 2..5 at 0, 3, 6, 9

static std::vector<std::uint32_t> breakpointsAt(Machine& m, const std::string& file, std::vector<std::size_t> lines) {
  return m.arch.set_breakpoints({{file, std::move(lines)}});
}

TEST(breakpoint_stops_before_its_line) {
  Machine m; std::string s = BP_PROGRAM; m.arch.load_file(s);
  CHECK(breakpointsAt(m, "", {4}) == std::vector<std::uint32_t>{6});
  const std::size_t from = m.events.size();
  CHECK(m.arch.step(10) == 2);
  const nlohmann::json ev = m.events.events_since(from);
  CHECK(ev.back()["type"] == "BreakpointHit" || countEvents(ev, "BreakpointHit") == 1);
  const nlohmann::json* hit = firstEvent(ev, "BreakpointHit");
  CHECK(hit != nullptr && (*hit)["address"] == 6);
  CHECK(reg(m, "PC") == 6);
  CHECK(reg(m, "A") == 3);
}

TEST(breakpoint_continue_runs_it_first) {
  Machine m; std::string s = BP_PROGRAM; m.arch.load_file(s);
  breakpointsAt(m, "", {4});
  m.arch.step(10);
  const std::size_t from = m.events.size();
  CHECK(m.arch.step(10) == 2);                       // ADD #3, HALT
  CHECK(reg(m, "A") == 6);
  CHECK(countEvents(m.events.events_since(from), "BreakpointHit") == 0);
}

TEST(breakpoint_at_batch_boundary) {
  Machine m; std::string s = BP_PROGRAM; m.arch.load_file(s);
  breakpointsAt(m, "", {4});
  const std::size_t from = m.events.size();
  CHECK(m.arch.step(2) == 2);                        // the batch ends right before the breakpoint
  CHECK(countEvents(m.events.events_since(from), "BreakpointHit") == 1);
  const std::size_t next = m.events.size();
  CHECK(m.arch.step(1) == 1);                        // ADD #3 runs, no new hit
  CHECK(countEvents(m.events.events_since(next), "BreakpointHit") == 0);
  CHECK(reg(m, "A") == 6);
}

TEST(breakpoint_multi_line_spec_takes_lowest_address) {
  Machine m; std::string s = BP_PROGRAM; m.arch.load_file(s);
  CHECK(breakpointsAt(m, "", {3, 4, 5}) == std::vector<std::uint32_t>{3});
}

TEST(breakpoint_line_without_instruction) {
  Machine m; std::string s = BP_PROGRAM; m.arch.load_file(s);
  CHECK(breakpointsAt(m, "", {1, 6}).empty());
  CHECK(m.arch.step(10) == 4);
}

TEST(breakpoint_follows_load_address) {
  Machine m;
  m.arch.load_files({{"p.asm", BP_PROGRAM}}, 0x1000);
  CHECK(breakpointsAt(m, "p.asm", {4}) == std::vector<std::uint32_t>{0x1006});
  m.arch.load_files({{"p.asm", BP_PROGRAM}}, 0);     // a reload resolves the stored spec again
  const std::size_t from = m.events.size();
  CHECK(m.arch.step(10) == 2);
  const nlohmann::json ev = m.events.events_since(from);
  const nlohmann::json* hit = firstEvent(ev, "BreakpointHit");
  CHECK(hit != nullptr && (*hit)["address"] == 6);
}

TEST(breakpoint_clear_keeps_specs_for_the_next_load) {
  Machine m; std::string s = BP_PROGRAM; m.arch.load_file(s);
  breakpointsAt(m, "", {4});
  m.arch.clear();
  m.arch.load_file(s);                               // load_file always names the file ""
  CHECK(m.arch.step(10) == 2);
}


// ---------------------------------------------------------------------------
// Interrupts, part 1: the status word layout and the internal registers.
static std::vector<byte_t> bytesOf(Machine& m, const char* name) { return m.registerAccessor.read(name); }

TEST(sw_after_load_is_supervisor_masked) {
  Machine m; std::string s = BP_PROGRAM; m.arch.load_file(s);
  CHECK(bytesOf(m, "SW") == (std::vector<byte_t>{0x80, 0x00, 0x00}));
  m.arch.reset();
  CHECK(bytesOf(m, "SW") == (std::vector<byte_t>{0x80, 0x00, 0x00}));
  m.arch.clear();
  CHECK(bytesOf(m, "SW") == (std::vector<byte_t>{0x80, 0x00, 0x00}));
}

TEST(cc_lives_in_bits_6_7) {
  Machine m;
  std::string s = "PROG START 0\n LDA #5\n COMP #5\n COMP #6\n COMP #4\n HALT\n END PROG\n";
  m.arch.load_file(s);
  m.arch.step(1);
  CHECK(bytesOf(m, "SW") == (std::vector<byte_t>{0x80, 0x00, 0x00}));  // LDA does not touch CC
  m.arch.step(1);
  CHECK(bytesOf(m, "SW") == (std::vector<byte_t>{0x81, 0x00, 0x00}));  // =
  m.arch.step(1);
  CHECK(bytesOf(m, "SW") == (std::vector<byte_t>{0x80, 0x00, 0x00}));  // <
  m.arch.step(1);
  CHECK(bytesOf(m, "SW") == (std::vector<byte_t>{0x82, 0x00, 0x00}));  // >
}

TEST(cc_branches_still_work) {
  Machine m;
  std::string s = "PROG START 0\n LDA #1\n COMP #1\n JEQ E1\n LDA #99\nE1 COMP #2\n JLT L1\n LDA #99\n"
                  "L1 COMP #0\n JGT G1\n LDA #99\nG1 HALT\n END PROG\n";
  m.arch.load_file(s);
  m.arch.step(100);
  CHECK(reg(m, "A") == 1);
}

TEST(internal_registers_exist) {
  Machine m; std::string s = BP_PROGRAM; m.arch.load_file(s);
  int found = 0;
  for (const auto& r : m.arch.info().registers) {
    const std::string name = r.name;  // a const char*: compare as text
    if (name == "TIMER" || name == "TICKS" || name == "PEND") {
      ++found;
      CHECK(r.type == RegisterType::INTERNAL);
      CHECK(r.width == 3);
      CHECK(reg(m, r.name) == 0);
    }
  }
  CHECK(found == 3);
}

TEST(privileged_instructions_are_flagged) {
  int privileged = 0;
  for (const InstructionSpec& row : kInstructionTable) {
    const bool wanted = row.mnemonic == "HIO" || row.mnemonic == "LPS" || row.mnemonic == "RD" || row.mnemonic == "SIO" ||
                        row.mnemonic == "SSK" || row.mnemonic == "STI" || row.mnemonic == "STSW" || row.mnemonic == "TD" ||
                        row.mnemonic == "TIO" || row.mnemonic == "WD";
    CHECK(hasFlag(row.flags, InstructionFlags::Privileged) == wanted);
    privileged += wanted;
  }
  CHECK(privileged == 10);
}


// ---------------------------------------------------------------------------
// Interrupts, part 2: entry through Beck's work areas, LPS/STSW/SVC, program interrupts.
// Work areas: I at 0x100, II at 0x130, III at 0x160, IV at 0x190; new SW +0, new PC +3, old SW +6,
// old PC +9, then A X L B S T F. Handlers live at 0x200 and up, the main program below 0x100.
static std::vector<nlohmann::json> interruptsIn(const nlohmann::json& events) {
  std::vector<nlohmann::json> taken;
  for (const auto& event : events) if (event["type"] == "InterruptTaken") taken.push_back(event);
  return taken;
}

static std::string runToHalt(Machine& m, std::size_t limit = 200) {
  try { m.arch.step(limit); } catch (const std::exception& e) { return e.what(); }
  return "";
}

TEST(svc_enters_and_lps_returns) {
  Machine m;
  std::string s = R"(PROG START 0
 LPS ENAB
NEXT LDA #5
 SVC 3
AFTER HALT
ENAB WORD 0x80F000
 WORD NEXT
 RESB 24
 ORG 0x100
 WORD 0x800000
 WORD HANDLER
 ORG 0x200
HANDLER LDA 0x106
 AND #255
 STA ICW
 LPS 0x106
ICW WORD 0
 END PROG
)";
  m.arch.load_file(s);
  const std::size_t from = m.events.size();
  CHECK(runToHalt(m).empty());
  const nlohmann::json ev = m.events.events_since(from);
  CHECK(countEvents(ev, "ProgramHalted") == 1);
  CHECK(memoryHex(m, 0x20C, 3) == "000003");         // ICW, after the four instructions of HANDLER
  CHECK(reg(m, "A") == 5);
  const auto taken = interruptsIn(ev);
  CHECK(taken.size() == 1);
  if (taken.size() == 1) {
    CHECK(taken[0]["class"] == 1 && taken[0]["icode"] == 3);
    CHECK(taken[0]["to"] == 0x200);
  }
  CHECK(memoryHex(m, 0x109, 3) == "000008");         // the old PC: the address of HALT after SVC
  CHECK(memoryHex(m, 0x106, 3) == "80F003");         // the old SW, ICODE set
  CHECK(reg(m, "PEND") == 0);
}

TEST(svc_masked_stays_pending) {
  Machine m;
  std::string s = R"(PROG START 0
 SVC 3
 LPS ENAB
AFTER HALT
ENAB WORD 0x808000
 WORD AFTER
 RESB 24
 ORG 0x100
 WORD 0x800000
 WORD HANDLER
 ORG 0x200
HANDLER LPS 0x106
 END PROG
)";
  m.arch.load_file(s);
  const std::size_t from = m.events.size();
  CHECK(m.arch.step(1) == 1);                        // SVC with class I masked: no entry
  CHECK((reg(m, "PEND") & 1) == 1);
  CHECK(interruptsIn(m.events.events_since(from)).empty());
  CHECK(runToHalt(m).empty());                       // LPS unmasks it: taken at that boundary
  const auto taken = interruptsIn(m.events.events_since(from));
  CHECK(taken.size() == 1);
  CHECK(reg(m, "PEND") == 0);
}

TEST(privileged_in_user_mode) {
  const char* program = R"(PROG START 0
 LPS ENAB
NEXT RD DEV
AFTER HALT
DEV BYTE X'F1'
ENAB WORD 0x004000
 WORD NEXT
 RESB 24
 ORG 0x130
 WORD 0x800000
 WORD HANDLER
 ORG 0x200
HANDLER LDA 0x136
 AND #255
 STA ICW
 HALT
ICW WORD 0
 END PROG
)";
  Machine m; std::string s = program; m.arch.load_file(s);
  const std::size_t from = m.events.size();
  CHECK(runToHalt(m).empty());
  const auto taken = interruptsIn(m.events.events_since(from));
  CHECK(taken.size() == 1);
  if (taken.size() == 1) CHECK(taken[0]["class"] == 2 && taken[0]["icode"] == 1);
  CHECK(memoryHex(m, 0x139, 3) == "000006");         // the old PC: after the RD
  CHECK(memoryHex(m, 0x20A, 3) == "000001");         // ICODE 01 stored

  // With class II masked the run stops, as an error, and SW is untouched.
  Machine masked;
  std::string t = program;
  const std::size_t pos = t.find("0x004000");
  t.replace(pos, 8, "0x000000");
  masked.arch.load_file(t);
  CHECK(contains(runToHalt(masked), "privileged instruction in user mode"));
  CHECK(bytesOf(masked, "SW") == (std::vector<byte_t>{0x00, 0x00, 0x00}));
}

TEST(illegal_opcode_saves_its_own_address) {
  const char* program = R"(PROG START 0
 LPS ENAB
NEXT BYTE X'8C'
 BYTE 0
 BYTE 0
 HALT
ENAB WORD 0x804000
 WORD NEXT
 RESB 24
 ORG 0x130
 WORD 0x800000
 WORD HANDLER
 ORG 0x200
HANDLER LDA 0x136
 AND #255
 STA ICW
 HALT
ICW WORD 0
 END PROG
)";
  Machine m; std::string s = program; m.arch.load_file(s);
  const std::size_t from = m.events.size();
  CHECK(runToHalt(m).empty());
  const auto taken = interruptsIn(m.events.events_since(from));
  CHECK(taken.size() == 1);
  if (taken.size() == 1) CHECK(taken[0]["class"] == 2 && taken[0]["icode"] == 0);
  CHECK(memoryHex(m, 0x139, 3) == "000003");         // the faulting instruction itself

  Machine masked;
  std::string t = program;
  t.replace(t.find("0x804000"), 8, "0x800000");
  masked.arch.load_file(t);
  CHECK(contains(runToHalt(masked), "Unknown opcode"));
}

TEST(division_by_zero_code_04) {
  const char* program = R"(PROG START 0
 LPS ENAB
NEXT LDA #7
 DIV #0
 HALT
ENAB WORD 0x804000
 WORD NEXT
 RESB 24
 ORG 0x130
 WORD 0x800000
 WORD HANDLER
 ORG 0x200
HANDLER LDS 0x136
 HALT
 END PROG
)";
  Machine m; std::string s = program; m.arch.load_file(s);
  const std::size_t from = m.events.size();
  CHECK(runToHalt(m).empty());
  const auto taken = interruptsIn(m.events.events_since(from));
  CHECK(taken.size() == 1);
  if (taken.size() == 1) CHECK(taken[0]["class"] == 2 && taken[0]["icode"] == 4);
  CHECK((reg(m, "S") & 0xFF) == 4);
  CHECK(reg(m, "A") == 7);                           // DIV changed nothing

  Machine masked;
  std::string t = program;
  t.replace(t.find("0x804000"), 8, "0x800000");
  masked.arch.load_file(t);
  CHECK(contains(runToHalt(masked), "division by zero"));
}

TEST(two_io_channels_lowest_first) {
  Machine m;
  std::string s = R"(PROG START 0
 LPS ENAB
NEXT LDA #1
 HALT
ENAB WORD 0x801000
 WORD NEXT
 RESB 24
 ORG 0x190
 WORD 0x800000
 WORD HAND
 ORG 0x200
HAND LDA SEQ
 MUL #16
 STA SEQ
 LDA 0x196
 AND #255
 ADD SEQ
 STA SEQ
 LPS 0x196
SEQ WORD 0
 END PROG
)";
  m.arch.load_file(s);
  m.arch.raise_io(0x20);
  m.arch.raise_io(0x10);
  m.arch.raise_io(0x25);                             // the same channel again: it coalesces
  CHECK(reg(m, "PEND") == 0x600);                    // channels 1 and 2
  const std::size_t from = m.events.size();
  CHECK(runToHalt(m).empty());
  const auto taken = interruptsIn(m.events.events_since(from));
  CHECK(taken.size() == 2);
  if (taken.size() == 2) CHECK(taken[0]["icode"] == 1 && taken[1]["icode"] == 2 && taken[0]["class"] == 4);
  CHECK(memoryHex(m, 0x200 + 8 * 3, 3) == "000012");
  CHECK(reg(m, "PEND") == 0);
  CHECK(reg(m, "A") == 1);
}


// ---------------------------------------------------------------------------
// Interrupts, part 3: the interval timer, IDLE and device signals.
static int executedBeforeInterrupt(const nlohmann::json& events, const char* afterMnemonic) {
  bool started = false;
  int count = 0;
  for (const auto& event : events) {
    if (event["type"] == "InstructionExecuted" && !event["instruction"].is_null() &&
        event["instruction"]["mnemonic"] == afterMnemonic) { started = true; count = 0; continue; }
    if (started && event["type"] == "InstructionExecuted") ++count;
    if (started && event["type"] == "InterruptTaken") return count;
  }
  return -1;
}

static const char* TIMER_PROGRAM = R"(PROG START 0
 LPS ENAB
NEXT STI T3
 LDA #1
 LDA #2
 LDA #3
 LDA #4
 LDA #5
 LDA #6
 LDA #7
 HALT
T3 WORD 3
ENAB WORD 0x802000
 WORD NEXT
 RESB 24
 ORG 0x160
 WORD 0x800000
 WORD HAND
 ORG 0x200
HAND HALT
 END PROG
)";

TEST(timer_counts_instructions_with_base) {
  for (int base : {1, 2}) {
    Machine m; std::string s = TIMER_PROGRAM; m.arch.load_file(s);
    m.arch.set_timer_base(base);
    const std::size_t from = m.events.size();
    CHECK(runToHalt(m).empty());
    const nlohmann::json ev = m.events.events_since(from);
    CHECK(executedBeforeInterrupt(ev, "STI") == 3 * base);   // STI itself does not tick
    CHECK(reg(m, "A") == static_cast<std::uint32_t>(3 * base));
    const auto taken = interruptsIn(ev);
    CHECK(taken.size() == 1 && taken[0]["class"] == 3 && taken[0]["icode"] == 0);
    CHECK(reg(m, "TIMER") == 0);
    CHECK(reg(m, "TICKS") == 0);
    CHECK(reg(m, "PEND") == 0);
  }
}

TEST(timer_stops_while_idle) {
  Machine m;
  std::string s = R"(PROG START 0
 STI T9
 LPS ENAB
T9 WORD 9
ENAB WORD 0xC01000
 WORD T9
 RESB 24
 END PROG
)";
  m.arch.load_file(s);
  CHECK(m.arch.step(2) == 2);                        // STI, LPS: now idle
  const std::uint32_t timer = reg(m, "TIMER");
  CHECK(timer > 0);
  for (int i = 0; i < 5; ++i) CHECK(m.arch.step(10) == 0);
  CHECK(reg(m, "TIMER") == timer);
}

TEST(nested_timer_inside_io_like_fig_6_6) {
  Machine m;
  std::string s = R"(PROG START 0
 LPS ENAB
NEXT LDA #11
 LDX #22
 LDS #33
 LDT #44
 COMP #11
 HALT
ENAB WORD 0x801000
 WORD NEXT
 RESB 24
 ORG 0x160
 WORD 0x800000
 WORD TMH
 ORG 0x190
 WORD 0x802000
 WORD IOH
 ORG 0x200
IOH LDA #77
 LDX #88
 COMP #0
 STI ONE
 LDS #5
 LDT #6
 LPS 0x196
ONE WORD 1
 ORG 0x300
TMH LDA #99
 LPS 0x166
 END PROG
)";
  m.arch.load_file(s);
  CHECK(m.arch.step(6) == 6);                        // LPS, LDA, LDX, LDS, LDT, COMP
  const std::uint32_t swBefore = reg(m, "SW") & ~0xFFu;
  CHECK(((reg(m, "SW") >> 16) & 3) == 1);                    // CC '='
  m.arch.raise_io(0x10);
  const std::size_t from = m.events.size();
  CHECK(runToHalt(m).empty());
  const auto taken = interruptsIn(m.events.events_since(from));
  CHECK(taken.size() == 2);
  if (taken.size() == 2) CHECK(taken[0]["class"] == 4 && taken[1]["class"] == 3);
  CHECK(reg(m, "A") == 11 && reg(m, "X") == 22 && reg(m, "S") == 33 && reg(m, "T") == 44);
  CHECK((reg(m, "SW") & ~0xFFu) == swBefore);
  CHECK(((reg(m, "SW") >> 16) & 3) == 1);
  CHECK(reg(m, "PEND") == 0);
}

static const char* IDLE_PROGRAM = R"(PROG START 0
 LPS ENAB
NEXT HALT
ENAB WORD 0xC01000
 WORD NEXT
 RESB 24
 ORG 0x190
 WORD 0x800000
 WORD HAND
 ORG 0x200
HAND HALT
 END PROG
)";

TEST(idle_wakes_on_io) {
  Machine m; std::string s = IDLE_PROGRAM; m.arch.load_file(s);
  CHECK(m.arch.step(1) == 1);                        // LPS: idle from now on
  const std::size_t from = m.events.size();
  CHECK(m.arch.step(10) == 0);
  CHECK(countEvents(m.events.events_since(from), "CpuIdle") == 1);
  const std::size_t polled = m.events.size();
  CHECK(m.arch.step(10) == 0);                       // still idle: nothing new to say
  CHECK(countEvents(m.events.events_since(polled), "CpuIdle") == 0);

  m.arch.raise_io(0x10);
  const std::size_t wake = m.events.size();
  CHECK(m.arch.step(10) == 1);                       // the handler's HALT
  const nlohmann::json ev = m.events.events_since(wake);
  CHECK(interruptsIn(ev).size() == 1);
  CHECK(countEvents(ev, "ProgramHalted") == 1);
  CHECK((reg(m, "SW") & interrupts::SW_IDLE) == 0);
}

TEST(idle_with_io_masked_stops) {
  Machine m;
  std::string s = IDLE_PROGRAM;
  s.replace(s.find("0xC01000"), 8, "0xC00000");
  m.arch.load_file(s);
  CHECK(m.arch.step(1) == 1);
  CHECK(contains(runToHalt(m, 10), "CPU idle with I/O interrupts masked"));
}

TEST(raise_io_reports_the_pending_set) {
  Machine m; std::string s = BP_PROGRAM; m.arch.load_file(s);
  CHECK(m.arch.raise_io(0x10) == 0x200);
  CHECK(m.arch.raise_io(0xF1) == (0x200u | 0x800000u));
  CHECK(m.arch.raise_io(0x12) == (0x200u | 0x800000u));  // the same channel coalesces
}


// ---------------------------------------------------------------------------
// Interrupts, part 4: Step Back and breakpoints across interrupt entries.
static const char* IO_PROGRAM = R"(PROG START 0
 LPS ENAB
NEXT LDA #1
 LDA #2
 HALT
ENAB WORD 0x801000
 WORD NEXT
 RESB 24
 ORG 0x190
 WORD 0x800000
 WORD HAND
 ORG 0x200
HAND LDA #9
 HALT
 END PROG
)";

TEST(step_back_undoes_entry_with_instruction) {
  Machine m;
  std::string s = R"(PROG START 0
 LPS ENAB
NEXT LDA #5
 SVC 3
AFTER HALT
ENAB WORD 0x80F000
 WORD NEXT
 RESB 24
 ORG 0x100
 WORD 0x800000
 WORD HANDLER
 ORG 0x200
HANDLER LPS 0x106
 END PROG
)";
  m.arch.load_file(s);
  const std::size_t floor = m.events.cursor();
  CHECK(m.arch.step(2) == 2);                        // LPS, LDA
  const auto swBefore = bytesOf(m, "SW");
  const auto pcBefore = reg(m, "PC");
  const auto workArea = memoryHex(m, 0x106, 30);
  CHECK(m.arch.step(1) == 1);                        // SVC, and the entry that follows it
  CHECK(reg(m, "PC") == 0x200);
  CHECK(memoryHex(m, 0x106, 30) != workArea);        // the old SW, PC and registers are stored

  bool ok = false;
  stepBack(m, floor, ok);                            // undoes the SVC and its entry together
  CHECK(ok);
  CHECK(bytesOf(m, "SW") == swBefore);
  CHECK(reg(m, "PC") == pcBefore);
  CHECK(reg(m, "A") == 5);
  CHECK(memoryHex(m, 0x106, 30) == workArea);
  CHECK(reg(m, "PEND") == 0);

  CHECK(m.arch.step(1) == 1);                        // the SVC runs and is taken again
  CHECK(reg(m, "PC") == 0x200);
}

TEST(step_back_keeps_external_signal) {
  Machine m; std::string s = IO_PROGRAM; m.arch.load_file(s);
  const std::size_t floor = m.events.cursor();
  CHECK(m.arch.step(2) == 2);                        // LPS (class IV unmasked), LDA #1
  m.arch.raise_io(0x10);
  bool ok = false;
  stepBack(m, floor, ok);                            // undoes LDA #1, and the raise with it...
  CHECK(ok);
  CHECK(reg(m, "A") == 0);
  CHECK(reg(m, "PEND") == 0x200);                    // ...but the signal is still pending
  const std::size_t from = m.events.size();
  CHECK(m.arch.step(1) == 0);                        // the entry only
  CHECK(interruptsIn(m.events.events_since(from)).size() == 1);
  CHECK(reg(m, "PC") == 0x200);
  CHECK(reg(m, "PEND") == 0);
}

TEST(step_back_over_a_signal_raised_before_the_instruction_keeps_it_undone) {
  Machine m; std::string s = IO_PROGRAM; m.arch.load_file(s);
  const std::size_t floor = m.events.cursor();
  CHECK(m.arch.step(1) == 1);                        // LPS
  m.arch.raise_io(0x10);                             // raised before LDA #1: the entry comes first
  CHECK(m.arch.step(1) == 0);                        // entry
  CHECK(m.arch.step(1) == 1);                        // the handler's LDA #9
  bool ok = false;
  stepBack(m, floor, ok);                            // undo LDA #9
  CHECK(ok);
  CHECK(reg(m, "PC") == 0x200);
  CHECK(reg(m, "PEND") == 0);                        // the entry consumed the signal, still consumed
}

// Source lines of IO_PROGRAM: HAND is line 13.
TEST(breakpoint_on_handler_first_line) {
  Machine m; std::string s = IO_PROGRAM; m.arch.load_file(s);
  CHECK(breakpointsAt(m, "", {13}) == std::vector<std::uint32_t>{0x200});
  CHECK(m.arch.step(1) == 1);                        // LPS
  m.arch.raise_io(0x10);
  const std::size_t from = m.events.size();
  CHECK(m.arch.step(10) == 0);                       // the entry, then the breakpoint on the handler
  const nlohmann::json ev = m.events.events_since(from);
  CHECK(interruptsIn(ev).size() == 1);
  const nlohmann::json* hit = firstEvent(ev, "BreakpointHit");
  CHECK(hit != nullptr && (*hit)["address"] == 0x200);
  CHECK(m.arch.step(10) == 2);                       // continuing runs the handler
}

TEST(single_step_takes_only_the_entry) {
  Machine m; std::string s = IO_PROGRAM; m.arch.load_file(s);
  CHECK(m.arch.step(1) == 1);                        // LPS
  m.arch.raise_io(0x10);
  const std::size_t from = m.events.size();
  CHECK(m.arch.step(1) == 0);
  const nlohmann::json ev = m.events.events_since(from);
  CHECK(interruptsIn(ev).size() == 1);
  CHECK(countEvents(ev, "InstructionExecuted") == 0);
  CHECK(reg(m, "PC") == 0x200);
  const nlohmann::json* preview = nullptr;
  for (const auto& event : ev) if (event["type"] == "InstructionFetched") preview = &event;
  CHECK(preview != nullptr && (*preview)["address"] == 0x200 && (*preview)["preview"] == true);
}


// ---------------------------------------------------------------------------
// The undo limit: the history keeps the last N completed instructions, positions stay global.
static const char* COUNT_PROGRAM = "PROG START 0\nLOOP ADD #1\n J LOOP\n END PROG\n";

TEST(history_is_bounded_by_the_undo_limit) {
  Machine m; std::string s = COUNT_PROGRAM; m.arch.load_file(s);
  m.events.set_undo_limit(100);
  std::size_t largest = 0;
  for (int batch = 0; batch < 200; ++batch) {       // 200,000 instructions, over a million events
    CHECK(m.arch.step(1000) == 1000);
    m.events.trim();
    largest = std::max(largest, m.events.retained());
  }
  // At most 12 events an instruction (an interrupt-free ADD or J makes about 6), plus the events since the last one.
  CHECK(largest <= 100 * 12 + 50);
  CHECK(m.events.size() > 1'000'000);                // positions are global counters, not retained counts
}

TEST(step_back_stops_at_the_undo_limit) {
  Machine m; std::string s = COUNT_PROGRAM; m.arch.load_file(s);
  const std::size_t floor = m.events.cursor();
  m.events.set_undo_limit(100);
  m.arch.step(50);
  m.events.trim();
  const std::uint32_t a50 = reg(m, "A"), pc50 = reg(m, "PC");
  m.arch.step(100);                                  // 150 in all
  m.events.trim();
  bool ok = false;
  int undone = 0;
  for (;;) { stepBack(m, floor, ok); if (!ok) break; ++undone; }
  CHECK(undone == 100);                              // the 101st fails
  CHECK(reg(m, "A") == a50 && reg(m, "PC") == pc50); // the state 100 instructions earlier
}

TEST(undo_limit_zero_disables_step_back) {
  Machine m; std::string s = COUNT_PROGRAM; m.arch.load_file(s);
  const std::size_t floor = m.events.cursor();
  m.events.set_undo_limit(0);
  m.arch.step(10);
  m.events.trim();
  bool ok = true;
  stepBack(m, floor, ok);
  CHECK(!ok);
  CHECK(m.events.retained() <= 12);                  // nothing to undo, so nothing kept
}

TEST(trimming_keeps_the_events_after_the_cursor_and_the_global_positions) {
  Machine m; std::string s = COUNT_PROGRAM; m.arch.load_file(s);
  m.events.set_undo_limit(5);
  m.arch.step(40);
  const std::size_t end = m.events.size();
  m.events.trim();
  CHECK(m.events.size() == end);                     // the log's end did not move
  const nlohmann::json all = m.events.events_since(0);
  CHECK(all.size() == m.events.retained());          // asking for a trimmed position starts at the oldest event kept
  const std::size_t from = m.events.size();
  m.arch.step(3);
  CHECK(m.events.events_since(from).size() > 0);     // a new batch is read from its own position
}


// ---------------------------------------------------------------------------
// Lean batches: the summary of a batch against a full replay of its events.
static const char* LEAN_PROGRAM = R"(PROG START 0
 LDA #5
LOOP ADD #1
 STA RES
 STA RES2
 COMP #40
 JLT LOOP
 LDX #7
 LDS #0
 HALT
RES WORD 0
RES2 WORD 0
 END PROG
)";

// What a client that applies every event of a batch ends up with: the last value of each register that
// changed, and every memory byte written.
static void replay(const nlohmann::json& events, std::map<std::string, std::vector<int>>& registers,
                   std::map<std::string, std::vector<int>>& firsts, std::map<std::uint64_t, int>& memory) {
  for (const auto& event : events) {
    if (event["type"] == "RegisterWrite") {
      const std::string name = event["name"];
      if (!firsts.count(name)) firsts[name] = event["old_value"].get<std::vector<int>>();
      registers[name] = event["value"].get<std::vector<int>>();
    } else if (event["type"] == "MemoryWrite") {
      const auto bytes = event["value"].get<std::vector<int>>();
      for (std::size_t i = 0; i < bytes.size(); ++i) memory[event["address"].get<std::uint64_t>() + i] = bytes[i];
    }
  }
}

TEST(lean_summary_equals_a_full_replay) {
  Machine full; std::string s = LEAN_PROGRAM; full.arch.load_file(s);
  Machine lean; std::string t = LEAN_PROGRAM; lean.arch.load_file(t);
  const std::size_t fromFull = full.events.size();
  const std::size_t fromLean = lean.events.size();
  const std::size_t ran = lean.arch.step(500);
  CHECK(full.arch.step(500) == ran);

  std::map<std::string, std::vector<int>> registers, firsts;
  std::map<std::uint64_t, int> memory;
  replay(full.events.events_since(fromFull), registers, firsts, memory);

  const nlohmann::json summary = lean.events.summarize_since(fromLean);
  CHECK(summary["executed"] == ran && ran == 179);

  // The registers: those whose value changed in the batch, with their final value.
  std::map<std::string, std::vector<int>> changed;
  for (const auto& [name, value] : registers)
    if (value != firsts[name]) changed[name] = value;
  std::map<std::string, std::vector<int>> summarized;
  for (const auto& [name, value] : summary["registers"].items()) summarized[name] = value.get<std::vector<int>>();
  CHECK(summarized == changed);

  // The memory: the same bytes, in ranges sorted by address.
  std::map<std::uint64_t, int> ranges;
  std::uint64_t last = 0;
  for (const auto& range : summary["memory"]) {
    const std::uint64_t address = range[0];
    CHECK(ranges.empty() || address > last + 1);     // adjacent or overlapping ranges were merged
    const auto bytes = range[1].get<std::vector<int>>();
    for (std::size_t i = 0; i < bytes.size(); ++i) ranges[address + i] = bytes[i];
    last = address + bytes.size() - 1;
  }
  CHECK(ranges == memory);
}

TEST(lean_summary_lists_the_events_the_ui_acts_on_and_the_last_preview) {
  Machine m;
  std::string s = "ECHO START 0\nLOOP TD IN\n JEQ LOOP\n RD IN\n COMP #0\n JEQ DONE\n WD OUT\n J LOOP\nDONE HALT\nIN BYTE X'F1'\nOUT BYTE X'05'\n END ECHO\n";
  m.arch.load_file(s);
  m.arch.provide_input({'A', 'B', 0x00});
  const std::size_t from = m.events.size();
  m.arch.step(1000);
  const nlohmann::json summary = m.events.summarize_since(from);
  std::vector<std::string> types;
  for (const auto& event : summary["events"]) types.push_back(event["type"]);
  CHECK(std::count(types.begin(), types.end(), "DeviceWrite") == 2);
  CHECK(std::count(types.begin(), types.end(), "ProgramHalted") == 1);
  for (const auto& type : types)
    CHECK(type == "DeviceWrite" || type == "ProgramHalted" || type == "InputRequested" || type == "BreakpointHit" ||
          type == "InterruptTaken" || type == "CpuIdle" || type == "InstructionFetched");
  // No preview after HALT, so no preview at all here; a run that goes on has exactly one, and it is last.
  CHECK(std::count(types.begin(), types.end(), "InstructionFetched") == 0);

  Machine n; std::string t = LEAN_PROGRAM; n.arch.load_file(t);
  const std::size_t start = n.events.size();
  n.arch.step(10);
  const nlohmann::json running = n.events.summarize_since(start);
  CHECK(running["events"].size() == 1);
  CHECK(running["events"][0]["type"] == "InstructionFetched" && running["events"][0]["preview"] == true);
}

TEST(lean_summary_leaves_out_a_register_written_back_to_its_old_value) {
  Machine m;
  std::string s = "PROG START 0\n LDA #0\n LDA #7\n LDA #0\n LDX #3\n HALT\n END PROG\n";
  m.arch.load_file(s);
  const std::size_t from = m.events.size();
  m.arch.step(10);
  const nlohmann::json summary = m.events.summarize_since(from);
  CHECK(!summary["registers"].contains("A"));        // A went 0, 7, 0
  CHECK(summary["registers"].contains("X"));
  CHECK(summary["registers"].contains("PC"));
}

TEST(undoable_counts_the_instructions_step_back_can_still_undo) {
  Machine m; std::string s = COUNT_PROGRAM; m.arch.load_file(s);
  const std::size_t floor = m.events.cursor();
  m.events.set_undo_limit(100);
  m.arch.step(30);
  CHECK(m.events.undoable(floor) == 30);
  m.arch.step(300);
  m.events.trim();
  CHECK(m.events.undoable(floor) == 100);
  m.events.set_undo_limit(5);
  m.events.trim();
  CHECK(m.events.undoable(floor) == 5);
}

// ---------------------------------------------------------------------------
// Channel F means "device F1 has unread input": an RD that empties the queue clears its PEND bit.
static const char* READ_F1 = "P START 0\n RD IN\n RD IN\n HALT\nIN BYTE X'F1'\n END P\n";

TEST(rd_that_empties_the_f1_queue_clears_channel_f) {
  Machine m; std::string s = READ_F1; m.arch.load_file(s);
  m.arch.provide_input({'A'});
  m.arch.raise_io(0xF1);
  m.arch.raise_io(0x10);                                        // another channel: not F1's business
  CHECK(Word::from_bytes(m.registerAccessor.read("PEND")).as_unsigned() == (0x800000u | 0x200u));
  CHECK(m.arch.step(1) == 1);                                   // the RD takes the last byte
  CHECK(Word::from_bytes(m.registerAccessor.read("PEND")).as_unsigned() == 0x200u);
}

TEST(rd_that_leaves_input_keeps_channel_f) {
  Machine m; std::string s = READ_F1; m.arch.load_file(s);
  m.arch.provide_input({'A', 'B'});
  m.arch.raise_io(0xF1);
  m.arch.step(1);                                               // one byte is left
  CHECK(Word::from_bytes(m.registerAccessor.read("PEND")).as_unsigned() == 0x800000u);
  m.arch.step(1);
  CHECK(Word::from_bytes(m.registerAccessor.read("PEND")).as_unsigned() == 0u);
}

TEST(step_back_over_the_rd_that_cleared_channel_f_sets_it_again) {
  Machine m; std::string s = READ_F1; m.arch.load_file(s);
  m.arch.provide_input({'A'});
  m.arch.raise_io(0xF1);
  const std::size_t floor = m.events.cursor();
  m.arch.step(1);
  bool ok = false;
  stepBack(m, floor, ok);
  CHECK(ok);
  CHECK(Word::from_bytes(m.registerAccessor.read("PEND")).as_unsigned() == 0x800000u);
}

int main(int argc, char** argv) {
  if (argc > 2) {
    std::fprintf(stderr, "Usage: %s [test_case]\n", argv[0]);
    return 2;
  }

  const std::string selected = argc == 2 ? argv[1] : "";
  bool found = selected.empty();
  for (auto& [name, fn] : registry()) {
    if (!selected.empty() && selected != name) continue;
    found = true;
    const int before = g_failures;
    fn();
    std::printf("[%s] %s\n", g_failures == before ? " OK " : "FAIL", name);
  }

  if (!found) {
    std::fprintf(stderr, "Unknown test case: %s\n", selected.c_str());
    return 2;
  }

  std::printf("\n%d checks, %d failures\n", g_checks, g_failures);
  return g_failures ? 1 : 0;
}
