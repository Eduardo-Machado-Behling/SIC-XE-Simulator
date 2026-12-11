#include "SICXE.hpp"

#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <exception>
#include <memory>
#include <optional>
#include <regex>
#include <sstream>
#include <stdexcept>
#include <string>
#include <unordered_map>

#include "DecodedInstruction.hpp"
#include "InstructionSet.hpp"
#include "memory/Memory.hpp"
#include "LinkReportJson.hpp"
#include "MacroReportJson.hpp"
#include "architecture/ExecutionEvent.hpp"
#include "architecture/RegisterDescription.hpp"
#include "architecture/events/MacrosExpanded.hpp"
#include "architecture/events/ProgramAssembled.hpp"
#include "architecture/events/ProgramLinked.hpp"
#include "architecture/events/ProgramCleared.hpp"
#include "architecture/events/BreakpointHit.hpp"
#include "architecture/events/InputRequested.hpp"
#include "architecture/events/CpuIdle.hpp"
#include "architecture/events/InterruptTaken.hpp"
#include "architecture/events/InstructionExecuted.hpp"
#include "architecture/events/ProgramHalted.hpp"
#include "assembler/linker.hpp"
#include "assembler/loader.hpp"
#include "assembler/object_text.hpp"
#include "common/Byte.hpp"
#include "essentials/Word.hpp"

const std::vector<RegisterDescription> REGISTERS = {
    {1, "A", "Accumulator; used for arithmetic operations", 3},
    {2, "X", "Index register; used for addressing", 3},
    {3,
     "L",
     "Linkage register; the Jump to Subroutine (JSUB) instruction stores the return address in "
     "this register",
     3},
    {4, "B", "Base register; used for addressing", 3},
    {5, "S", "General working register-no special use", 3, RegisterType::GENERAL_PURPOSE},
    {6, "T", "General working register-no special use", 3, RegisterType::GENERAL_PURPOSE},
    {7, "F", "Floating-point accumulator (48 bits)", 6},
    {8,
     "PC",
     "Program counter; contains the address of the next instruction to be fetched for execution",
     3},
    {9,
     "SW",
     "Status word (Beck, Appendix C): MODE bit 0, IDLE bit 1, ID bits 2-5, CC bits 6-7, MASK bits 8-11, "
     "ICODE bits 16-23",
     3},
    // Machine state the interrupt model keeps in registers, so that every change is a RegisterWrite
    // the client sees and Step Back undoes. The client shows them apart from the register grid.
    {100, "TIMER", "Interval timer (class III interrupt when it reaches 0)", 3, RegisterType::INTERNAL},
    {101, "TICKS", "Instructions executed toward the next timer tick", 3, RegisterType::INTERNAL},
    {102,
     "PEND",
     "Pending interrupts: class I 0x000001, II 0x000002, III 0x000004; I/O channel c (0-F) 0x000100 << c",
     3,
     RegisterType::INTERNAL}};

SICXE::SICXE(MemoryAccessor& memoryAccessor,
             RegisterAccessor& registerAccessor,
             architecture::events::InstructionExecutor& instructionExecutor)
    : IArchitecture(memoryAccessor, registerAccessor, instructionExecutor) {
    m_info.name = "SIC/XE";
    m_info.description = "SIC/XE architecture";

    m_info.memory.address_space_size = 1 << 20;
    m_info.memory.address_width = 4;
    m_info.memory.word_size = 3;
    m_buffer.reserve(m_info.memory.address_width);

    m_info.registers = std::move(REGISTERS);

    m_info.instructions = m_set.descriptions();

    m_memoryAccessor.link(&m_events);
    m_registerAccessor.link(&m_events);
}

const ArchitectureInfo& SICXE::info() const noexcept {
    return m_info;
}

void SICXE::reset() {
    m_halted = false;
    m_devices.input.clear();
    m_devices.consumed.clear();
    m_devices.executed = 0;

    initialize_registers();

    fetch_for_debugger(m_programStart, /*preview=*/true);
}

// Every register zero, PC at the program start, and SW supervisor mode with every interrupt class
// masked: a bare machine with no operating system, so programs that never touch SW run as before.
void SICXE::initialize_registers() {
    m_idleAnnounced = false;
    m_signals.clear();
    for (auto& r : m_info.registers) {
        if (r.name == "PC")
            m_registerAccessor.write("PC", Word(m_programStart).to_bytes());
        else if (r.name == "SW")
            m_registerAccessor.write("SW", Word(0x800000).to_bytes());
        else
            m_registerAccessor.clear(r.name);
    }
}

void SICXE::clear() {
    m_memoryAccessor.clear();
    m_assembler.clear();
    m_instructionSourceLines.clear();
    m_breakpoints.clear();  // the specs stay for the next load
    m_halted = false;
    m_devices.input.clear();
    m_devices.attached.clear();
    m_devices.consumed.clear();
    m_devices.executed = 0;

    initialize_registers();

    m_instructionExecutor.execute(std::make_unique<architecture::events::ProgramCleared>());
}

void SICXE::fetch_for_debugger(std::uint64_t address, bool preview) {
    const std::size_t memorySize = m_info.memory.address_space_size;
    const std::size_t fetchSize = m_info.memory.address_width;
    if ((address > memorySize ||
         fetchSize > memorySize - static_cast<std::size_t>(address)) && preview)
        return;

    const auto source = m_instructionSourceLines.find(static_cast<std::uint32_t>(address));
    std::optional<std::size_t> sourceLine;
    std::optional<std::string> sourceFile;
    if (source != m_instructionSourceLines.end()) {
        sourceLine = source->second.line;
        if (!source->second.file.empty())
            sourceFile = source->second.file;
    }
    m_memoryAccessor.fetch(address, fetchSize, m_buffer, sourceLine, preview, sourceFile);
}

namespace {

// Bytes of the instruction at the start of `raw`, from its format.
std::uint32_t instruction_length(const InstructionSet& set, const std::vector<byte_t>& raw) {
    const InstructionData* data = set.findByOpcode(raw[0] & 0xFC);
    if (data == nullptr || hasFormat(data->description.formats, InstructionFormat::Format1))
        return 1;
    if (hasFormat(data->description.formats, InstructionFormat::Format2))
        return 2;
    const bool sic = (raw[0] & 0x03) == 0;
    return (!sic && (raw[1] & 0x10)) ? 4 : 3;
}

} // namespace

std::uint32_t SICXE::register_value(const char* name) const {
    return Word::from_bytes(m_registerAccessor.peek(name)).as_unsigned();
}

std::uint32_t SICXE::raise_io(std::uint8_t device) {
    const std::uint32_t bit = interrupts::pend_io(device >> 4);
    // Step Back puts this signal back when it undoes the instruction the signal arrived after: a
    // device does not un-signal because the user stepped back.
    m_signals.push_back({m_devices.executed, bit});
    const std::uint32_t pending = register_value("PEND") | bit;
    if (pending != register_value("PEND"))
        m_registerAccessor.write("PEND", Word(pending).to_bytes());
    // A clock counts its signals (up to 255) until the program reads them with RD: the pending bit
    // holds one signal, the count says how many came while the program was busy.
    const auto attached = m_devices.attached.find(device);
    if (attached != m_devices.attached.end() && attached->second.kind == AttachedDevice::Kind::Clock &&
        attached->second.value < 255)
        ++attached->second.value;
    return pending;
}

void SICXE::set_timer_base(std::uint32_t n) {
    m_timerBase = n;
}

// The interval timer: down by 1 after every `m_timerBase` executed instructions, until it reaches 0 and
// the class III interrupt becomes pending. It stays at 0 until the next STI. An idle CPU executes
// nothing, so the timer does not run then.
void SICXE::tick_timer() {
    const std::uint32_t timer = register_value("TIMER");
    if (timer == 0)
        return;
    const std::uint32_t ticks = register_value("TICKS") + 1;
    if (ticks < m_timerBase) {
        m_registerAccessor.write("TICKS", Word(ticks).to_bytes());
        return;
    }
    if (register_value("TICKS") != 0)
        m_registerAccessor.write("TICKS", Word(0u).to_bytes());
    m_registerAccessor.write("TIMER", Word(timer - 1).to_bytes());
    if (timer == 1)
        m_registerAccessor.write("PEND", Word(register_value("PEND") | interrupts::PEND_TIMER).to_bytes());
}

// The entry sequence (Beck, Fig. 6.4): ICODE into the SW, then SW, PC and the registers into the
// work area of the class, then the work area's new SW and PC into the CPU. All of it is register and
// memory writes, so a client applies it and Step Back undoes it like an instruction.
void SICXE::enter_interrupt(interrupts::Class cls, std::uint8_t icode, std::uint32_t clearsPending) {
    const std::uint32_t area = interrupts::work_area(cls);
    const std::uint32_t oldPc = register_value("PC");
    const std::uint32_t oldSw = (register_value("SW") & ~interrupts::SW_ICODE) | icode;

    std::vector<byte_t> incoming;
    m_memoryAccessor.read(area + interrupts::NEW_SW, 6, incoming);   // new SW, new PC

    std::vector<byte_t> context = Word(oldSw).to_bytes();
    const std::vector<byte_t> pc = Word(oldPc).to_bytes();
    context.insert(context.end(), pc.begin(), pc.end());
    for (const char* name : {"A", "X", "L", "B", "S", "T", "F"}) {
        const std::vector<byte_t>& value = m_registerAccessor.peek(name);
        context.insert(context.end(), value.begin(), value.end());
    }
    m_memoryAccessor.write(area + interrupts::OLD_SW, context);

    m_registerAccessor.write("SW", std::vector<byte_t>(incoming.begin(), incoming.begin() + 3));
    m_registerAccessor.write("PC", std::vector<byte_t>(incoming.begin() + 3, incoming.begin() + 6));
    if (clearsPending != 0)
        m_registerAccessor.write("PEND", Word(register_value("PEND") & ~clearsPending).to_bytes());

    m_instructionExecutor.execute(std::make_unique<architecture::events::InterruptTaken>(
        static_cast<std::uint8_t>(cls), icode, oldPc, register_value("PC")));
}

// At an instruction boundary: the highest-priority pending interrupt that the SW's MASK allows.
bool SICXE::take_pending_interrupt() {
    const auto next = interrupts::next_pending(register_value("SW"), register_value("PEND"));
    if (!next)
        return false;
    enter_interrupt(next->cls, next->icode, next->clears);
    return true;
}

std::size_t SICXE::step(std::size_t count) {
    std::size_t executed = 0;
    bool entered = false;   // an interrupt entry moved the PC without an instruction
    std::uint32_t lastPc = 0;

    // The editor needs the preview of the next instruction only once, after the batch.
    const auto preview = [&] {
        if ((executed > 0 || entered) && !m_halted)
            fetch_for_debugger(register_value("PC"), /*preview=*/true);
    };
    // Checked after an instruction or an entry, so Continue from a breakpoint runs it first and a
    // batch that ends right before one cannot skip it.
    const auto at_breakpoint = [&] {
        const std::uint32_t nextPc = register_value("PC");
        if (m_breakpoints.count(nextPc) == 0)
            return false;
        m_instructionExecutor.execute(std::make_unique<architecture::events::BreakpointHit>(nextPc));
        return true;
    };

    // An instruction is done: count it, and tick the timer (STI itself does not tick the timer it sets).
    const auto completed = [&](bool ticks) {
        ++executed;
        ++m_devices.executed;
        if (ticks)
            tick_timer();
    };
    const auto idle = [&] { return (register_value("SW") & interrupts::SW_IDLE) != 0; };

    bool stop = false;
    try {
        // Signals that arrived while the machine was paused. A single Step that starts with one takes
        // only the entry, so one click shows the jump to the handler.
        if (take_pending_interrupt()) {
            entered = true;
            stop = at_breakpoint() || count == 1;
        }

        // IDLE (loaded by LPS, or by an entry's new SW): nothing runs until an I/O interrupt arrives. It is
        // announced here, once per wait, and not in mid-batch, so a client polling an idle CPU hears it once.
        if (idle()) {
            if ((register_value("SW") & interrupts::mask_bit(interrupts::Class::Io)) == 0)
                throw std::runtime_error("CPU idle with I/O interrupts masked");
            if (!m_idleAnnounced) {
                m_instructionExecutor.execute(std::make_unique<architecture::events::CpuIdle>());
                m_idleAnnounced = true;
            }
            stop = true;
        } else {
            m_idleAnnounced = false;
        }

        while (!stop && executed < count && !m_halted) {
            const std::uint32_t pc = register_value("PC");
            lastPc = pc;

            enum class Phase { Fetch, Decode, Execute } phase = Phase::Fetch;
            std::optional<DecodedInstruction> instruction;
            std::optional<std::uint8_t> fault;   // a program interrupt of this instruction
            std::exception_ptr original;
            try {
                fetch_for_debugger(pc, /*preview=*/false);
                phase = Phase::Decode;
                instruction.emplace(m_registerAccessor, m_memoryAccessor, m_set, m_buffer, m_instructionExecutor, pc);

                if (hasFlag(instruction->description->flags, InstructionFlags::Privileged) &&
                    (register_value("SW") & interrupts::SW_MODE) == 0)
                    throw interrupts::ProgramInterrupt(1, "privileged instruction in user mode");

                // An RD with nothing to read waits, and nothing of it has run.
                if (instruction->description->mnemonic == "RD" && instruction->value_operand() == INPUT_DEVICE &&
                    m_devices.input.empty()) {
                    m_instructionExecutor.execute(
                        std::make_unique<architecture::events::InputRequested>(INPUT_DEVICE));
                    break;
                }

                phase = Phase::Execute;
                instruction->execute(&m_devices);
            } catch (const interrupts::ProgramInterrupt& error) {
                fault = error.code;
                original = std::current_exception();
            } catch (const UnimplementedInstruction&) {
                fault = 0;
                original = std::current_exception();
            } catch (const MemoryOutOfBoundsException&) {
                fault = 2;
                original = std::current_exception();
            }

            if (fault) {
                // Class II masked: nothing can continue this instruction, so stop with the error, as
                // a run without interrupts always did (the SW stays as it was).
                if ((register_value("SW") & interrupts::mask_bit(interrupts::Class::Program)) == 0)
                    std::rethrow_exception(original);
                // The saved PC: the faulting instruction itself when its length is not known (illegal
                // instruction, a fetch out of range), else the next one.
                const bool lengthKnown = *fault != 0 && !(phase == Phase::Fetch);
                const std::uint32_t saved = lengthKnown ? pc + instruction_length(m_set, m_buffer) : pc;
                if (register_value("PC") != saved)
                    m_registerAccessor.write("PC", Word(saved).to_bytes());
                m_instructionExecutor.execute(std::make_unique<architecture::events::InstructionExecuted>(
                    instruction ? instruction->description : nullptr));
                completed(true);
                enter_interrupt(interrupts::Class::Program, *fault, 0);
                if (at_breakpoint() || idle())
                    break;
                continue;
            }

            completed(instruction->description->mnemonic != "STI");
            m_halted = instruction->description->mnemonic == "HALT";
            if (m_halted) {
                m_instructionExecutor.execute(std::make_unique<architecture::events::ProgramHalted>());
            } else {
                take_pending_interrupt();
                if (at_breakpoint() || idle())
                    break;
            }
        }
    } catch (...) {
        // Keep the editor on the instruction that failed, as a single step always did.
        if ((executed > 0 || entered) && !m_halted)
            fetch_for_debugger(lastPc, /*preview=*/true);
        throw;
    }
    preview();
    return executed;
}

std::vector<ExecutionEvent> SICXE::load_file(std::string& content) {
    return load_files({{"", content}}, 0, false);
}

void SICXE::load_hex_dump(const std::string& content) {
    static const std::regex hex_run(R"(([0-9a-fA-F]{2})+)");

    std::vector<byte_t> buff;
    std::istringstream stream(content);
    std::string line;

    std::getline(stream, line);

    while (std::getline(stream, line)) {
        std::smatch match;
        if (!std::regex_search(line, match, hex_run))
            continue;

        const std::string hex = match.str();
        for (size_t i = 0; i < hex.size(); i += 2) {
            buff.push_back(static_cast<byte_t>(std::stoi(hex.substr(i, 2), nullptr, 16)));
        }
    }

    m_memoryAccessor.write(0, buff);
    m_registerAccessor.write("PC", Word(0).to_bytes());
}

namespace {

// The diagnostics of one file; with several files each line says which file it is in.
std::string formatForFile(const std::string& path, const std::vector<sicxe::Diagnostic>& diagnostics, bool name) {
    std::string out;
    for (const auto& d : diagnostics)
        out += (name ? path + ":" : std::string()) + d.toString() + "\n";
    return out;
}

} // namespace

std::vector<ExecutionEvent> SICXE::load_files(const std::vector<SourceFile>& files,
                                              std::uint32_t loadAddress,
                                              bool relocateInLinker) {
    // Loading establishes a fresh memory/register/assembler state. These
    // mutations are recorded before parsing so a failed load still reports
    // the cleared state to the client through the websocket error response.
    m_programStart = 0;
    m_instructionSourceLines.clear();
    clear();

    if (files.empty())
        throw std::runtime_error("No file to load");
    const auto isHexDump = [](const SourceFile& file) { return !file.text.empty() && file.text[0] == ';'; };
    const bool anyHexDump = std::any_of(files.begin(), files.end(), isHexDump);

    if (anyHexDump) {
        if (files.size() > 1)
            throw std::runtime_error("a hex dump cannot be linked");
        if (loadAddress != 0)
            throw std::runtime_error("a hex dump cannot be relocated; set the load address to 0");
        load_hex_dump(files[0].text);
    } else {
        // Each file goes through the macro processor and the assembler on its own. The
        // report is emitted before assembling so a failed load still sends it; source_line
        // values below are lines of the file's MASMAPRG.ASM.
        const bool name = files.size() > 1;
        std::vector<sicxe::MacroResult> macros;
        std::vector<sicxe::LinkInput> inputs;
        std::vector<std::pair<std::string, std::string>> objectTexts;
        macros.reserve(files.size());
        for (const SourceFile& file : files) {
            macros.push_back(sicxe::MacroProcessor().process(file.text));
            const sicxe::MacroResult& expanded = macros.back();
            nlohmann::json report = sicxe::macroReportJson(expanded);
            if (!file.path.empty())
                report["source"] = sicxe::validUtf8(file.path);
            m_instructionExecutor.execute(std::make_unique<architecture::events::MacrosExpanded>(std::move(report)));
            if (!expanded.ok())
                throw std::runtime_error(formatForFile(file.path, expanded.diagnostics, name));

            sicxe::AssemblyResult assembled = m_assembler.assembleDetailed(expanded.text);
            if (!assembled.ok())
                throw std::runtime_error(formatForFile(
                    file.path, sicxe::remapAssemblyDiagnostics(expanded, file.text, assembled.info.diagnostics), name));
            for (auto& section : assembled.object.sections)
                section.sourceFile = file.path;
            objectTexts.push_back({file.path, sicxe::renderObjectText(assembled.object).text});
            inputs.push_back({file.path, std::move(assembled.object)});
        }

        // Linker-relocator: the linker starts at the load address, so the program is absolute
        // and the loader (which only relocates a program that starts at 0) moves nothing.
        const sicxe::LinkResult linked = sicxe::link(std::move(inputs), {relocateInLinker, loadAddress});
        const sicxe::LoadResult loaded = linked.ok()
            ? sicxe::relocateAndLoad(linked, relocateInLinker ? 0 : loadAddress, m_info.memory.address_space_size)
            : sicxe::LoadResult{};
        m_instructionExecutor.execute(std::make_unique<architecture::events::ProgramLinked>(
            sicxe::linkReportJson(linked, loaded, objectTexts, loadAddress, relocateInLinker)));

        std::string problems;
        for (const auto* diagnostics : {&linked.diagnostics, &loaded.diagnostics}) {
            for (const sicxe::FileDiagnostic& d : *diagnostics) {
                // The linker reports lines of each file's MASMAPRG.ASM: map them back to the source.
                std::vector<sicxe::Diagnostic> one{d.diagnostic};
                for (std::size_t i = 0; i < files.size(); ++i)
                    if (files[i].path == d.file) one = sicxe::remapAssemblyDiagnostics(macros[i], files[i].text, one);
                problems += formatForFile(d.file, one, name);
            }
        }
        if (!problems.empty())
            throw std::runtime_error(problems);

        for (const sicxe::LinkedSourceLocation& source : loaded.sourceMap)
            m_instructionSourceLines.emplace(static_cast<std::uint32_t>(source.address),
                                             SourceLocation{source.file, static_cast<std::size_t>(source.line)});
        m_programStart = static_cast<std::uint32_t>(loaded.entryPoint);
        m_memoryAccessor.write(0, loaded.memory);
        m_registerAccessor.write("PC", Word(m_programStart).to_bytes());

        // Report the symbol table to the editor's Assembler tab, in loaded addresses.
        const bool absolute = !linked.linked.sections.empty() && linked.linked.sections[0].start != 0;
        const std::int64_t shift = absolute ? 0 : static_cast<std::int64_t>(loadAddress);
        nlohmann::json symbols = nlohmann::json::array();
        for (const sicxe::SymbolRow& row : linked.symbols) {
            symbols.push_back({{"name", row.name},
                               {"value", row.value + (row.relative ? shift : 0)},
                               {"section", row.section},
                               {"file", row.file}});
        }
        // The literal table, in the same loaded addresses as the relative symbols.
        nlohmann::json literals = nlohmann::json::array();
        for (const sicxe::LinkedLiteral& literal : linked.literals) {
            std::string value;
            char digits[4];
            for (const std::uint8_t byte : literal.bytes) {
                std::snprintf(digits, sizeof digits, "%02X", byte);
                value += digits;
            }
            literals.push_back({{"name", sicxe::validUtf8(literal.text)},
                                {"value", value},
                                {"length", literal.bytes.size()},
                                {"address", static_cast<std::int64_t>(literal.address) + shift},
                                {"section", sicxe::validUtf8(literal.section)},
                                {"file", sicxe::validUtf8(literal.file)}});
        }
        m_instructionExecutor.execute(std::make_unique<architecture::events::ProgramAssembled>(
            nlohmann::json{{"symbols", symbols}, {"literals", literals}}));
    }
    m_halted = false;
    resolve_breakpoints();
    fetch_for_debugger(m_programStart, /*preview=*/true);
    return consume_events();
}

std::vector<std::uint32_t> SICXE::set_breakpoints(const std::vector<BreakpointSpec>& specs) {
    m_breakpointSpecs = specs;
    return resolve_breakpoints();
}

// Each spec stops before the first instruction (lowest address) of its lines: a macro call
// line maps to a whole expansion, and the breakpoint should hit once, not once per instruction.
std::vector<std::uint32_t> SICXE::resolve_breakpoints() {
    m_breakpoints.clear();
    for (const BreakpointSpec& spec : m_breakpointSpecs) {
        std::optional<std::uint32_t> lowest;
        for (const auto& [address, location] : m_instructionSourceLines) {
            const bool wanted = location.file == spec.file &&
                std::find(spec.lines.begin(), spec.lines.end(), location.line) != spec.lines.end();
            if (wanted && (!lowest || address < *lowest))
                lowest = address;
        }
        if (lowest)
            m_breakpoints.insert(*lowest);
    }
    std::vector<std::uint32_t> addresses(m_breakpoints.begin(), m_breakpoints.end());
    std::sort(addresses.begin(), addresses.end());
    return addresses;
}

std::vector<ExecutionEvent> SICXE::consume_events() {
    std::vector<ExecutionEvent> events;

    while (!m_events.empty()) {
        events.push_back(std::move(m_events.front()));
        m_events.pop();
    }

    return events;
}

void SICXE::provide_input(const std::vector<std::uint8_t>& bytes) {
    m_devices.input.insert(m_devices.input.end(), bytes.begin(), bytes.end());
}

namespace {

std::string device_name(std::uint8_t device) {
    static const char* HEX = "0123456789ABCDEF";
    return std::string{HEX[device >> 4], HEX[device & 0xF]};
}

void require_not_reserved(std::uint8_t device) {
    if (device == INPUT_DEVICE || device == OUTPUT_DEVICE)
        throw std::runtime_error("device F1 and 05 are reserved for the terminal");
}

} // namespace

void SICXE::attach_device(std::uint8_t device, const std::string& kind) {
    require_not_reserved(device);
    if (kind != "latch" && kind != "clock")
        throw std::runtime_error("device " + device_name(device) + " cannot be attached as " + kind);
    if (m_devices.attached.count(device) != 0)
        throw std::runtime_error("device " + device_name(device) + " is already attached");
    m_devices.attached[device] = {kind == "latch" ? AttachedDevice::Kind::Latch : AttachedDevice::Kind::Clock, 0};
}

void SICXE::detach_device(std::uint8_t device) {
    require_not_reserved(device);
    if (m_devices.attached.erase(device) == 0)
        throw std::runtime_error("device " + device_name(device) + " is not attached");
}

void SICXE::set_device(std::uint8_t device, std::uint8_t value) {
    require_not_reserved(device);
    const auto found = m_devices.attached.find(device);
    if (found == m_devices.attached.end())
        throw std::runtime_error("device " + device_name(device) + " is not attached");
    if (found->second.kind == AttachedDevice::Kind::Clock)
        throw std::runtime_error("device " + device_name(device) + " is a clock and has no value to set");
    found->second.value = value;
}

std::vector<IArchitecture::AttachedDeviceInfo> SICXE::attached_devices() const {
    std::vector<AttachedDeviceInfo> devices;
    for (const auto& [number, attached] : m_devices.attached)
        devices.push_back({number, attached.kind == AttachedDevice::Kind::Latch ? "latch" : "clock", attached.value});
    return devices;
}
void SICXE::instruction_undone() {
    if (m_devices.executed > 0)
        --m_devices.executed;
    // The RD that took a byte at this index is undone: the byte is next in line again.
    if (!m_devices.consumed.empty() && m_devices.consumed.back().first == m_devices.executed) {
        m_devices.input.push_front(m_devices.consumed.back().second);
        m_devices.consumed.pop_back();
    }
    m_halted = false;
    m_idleAnnounced = false;

    // The events undone included the PEND writes of device signals that arrived after that instruction;
    // PEND is back to its value before it, so OR those signals in again. They now arrived before the
    // instruction that will run next.
    std::uint32_t signals = 0;
    for (auto& [index, bit] : m_signals) {
        if (index == m_devices.executed + 1) {
            signals |= bit;
            index = m_devices.executed;
        }
    }
    if (signals != 0 && (register_value("PEND") | signals) != register_value("PEND"))
        m_registerAccessor.write("PEND", Word(register_value("PEND") | signals).to_bytes());

    fetch_for_debugger(Word::from_bytes(m_registerAccessor.read("PC")).as_unsigned(), /*preview=*/true);
}
