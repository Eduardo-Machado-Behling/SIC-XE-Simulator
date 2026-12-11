#pragma once

#include "Devices.hpp"
#include "assembler/assembler.hpp"

#include <unordered_map>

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

    void load_hex_dump(const std::string& content);

    void fetch_for_debugger(std::uint64_t address, bool preview);
};
