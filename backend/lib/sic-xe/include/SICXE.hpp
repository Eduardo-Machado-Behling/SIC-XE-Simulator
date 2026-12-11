#pragma once

#include "Devices.hpp"
#include "Interrupts.hpp"
#include "assembler/assembler.hpp"

#include <unordered_map>
#include <unordered_set>

#include "InstructionSet.hpp"
#include "architecture/IArchictecture.hpp"

class SICXE final : public IArchitecture {
public:
    SICXE(MemoryAccessor& memoryAccessor,
          RegisterAccessor& registerAccessor,
          architecture::events::InstructionExecutor& instructionExecutor);

    const ArchitectureInfo& info() const noexcept override;

    void reset() override;
    void clear() override;
    std::size_t step(std::size_t count) override;

    void provide_input(const std::vector<std::uint8_t>& bytes) override;
    void instruction_undone() override;
    std::uint32_t raise_io(std::uint8_t device) override;
    void set_timer_base(std::uint32_t n) override;
    std::vector<std::uint32_t> set_breakpoints(const std::vector<BreakpointSpec>& specs) override;

    void attach_device(std::uint8_t device, const std::string& kind) override;
    void detach_device(std::uint8_t device) override;
    void set_device(std::uint8_t device, std::uint8_t value) override;
    std::vector<AttachedDeviceInfo> attached_devices() const override;

    std::vector<ExecutionEvent> consume_events() override;
    std::vector<ExecutionEvent> load_file(std::string& content) override;
    std::vector<ExecutionEvent> load_files(const std::vector<SourceFile>& files,
                                           std::uint32_t loadAddress,
                                           bool relocateInLinker = false) override;

private:
    ArchitectureInfo m_info;
    InstructionSet m_set;

    sicxe::Assembler m_assembler;

    EventQueue m_events;
    std::vector<byte_t> m_buffer;
    bool m_halted = false;
    Devices m_devices{{}, m_instructionExecutor};
    std::uint32_t m_programStart = 0;
    struct SourceLocation {
        std::string file;  // empty when the load came from a bare string
        std::size_t line;
    };
    std::unordered_map<std::uint32_t, SourceLocation> m_instructionSourceLines;

    std::vector<BreakpointSpec> m_breakpointSpecs;
    std::unordered_set<std::uint32_t> m_breakpoints;
    std::vector<std::uint32_t> resolve_breakpoints();
    void initialize_registers();

    // Interrupts (Beck 6.2.1): the entry sequence and the checks at an instruction boundary.
    bool take_pending_interrupt();
    void enter_interrupt(interrupts::Class cls, std::uint8_t icode, std::uint32_t clearsPending);
    std::uint32_t register_value(const char* name) const;
    void tick_timer();
    std::uint32_t m_timerBase = 1;
    bool m_idleAnnounced = false;
    // Device signals as (instructions executed when it arrived, PEND bit), for Step Back.
    std::vector<std::pair<std::size_t, std::uint32_t>> m_signals;

    void load_hex_dump(const std::string& content);

    void fetch_for_debugger(std::uint64_t address, bool preview);
};
