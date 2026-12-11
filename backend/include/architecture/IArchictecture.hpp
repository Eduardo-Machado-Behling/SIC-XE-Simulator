#pragma once

#include <cstddef>
#include <cstdint>
#include <sstream>
#include <string>
#include <vector>

#include "architecture/ArchitectureInfo.hpp"
#include "architecture/ExecutionEvent.hpp"
#include "architecture/events/InstructionExecutor.hpp"

#include "memory/MemoryAccessor.hpp"
#include "memory/RegisterAccessor.hpp"

// One file of a program to load: its project path and its text.
struct SourceFile {
    std::string path;
    std::string text;
};

class IArchitecture {
public:
    IArchitecture(MemoryAccessor& memoryAccessor,
                  RegisterAccessor& registerAccessor,
                  architecture::events::InstructionExecutor& instructionExecutor)
        : m_memoryAccessor(memoryAccessor)
        , m_registerAccessor(registerAccessor)
        , m_instructionExecutor(instructionExecutor) {}
    virtual ~IArchitecture() = default;


    virtual const ArchitectureInfo& info() const noexcept = 0;


    virtual void reset() = 0;

    // Clears loaded memory/program metadata and resets the architecture state.
    virtual void clear() = 0;

    // Executes up to `count` instructions. It stops early after HALT, or before an RD that
    // is waiting for input. Returns the number of instructions executed.
    virtual std::size_t step(std::size_t count) = 0;

    // The host undid the last instruction's events: bring the architecture's own state back too
    // (the halted flag, an input byte RD took) and show the next instruction again.
    virtual void instruction_undone() = 0;

    // Queues bytes for the input device; RD reads them in order.
    virtual void provide_input(const std::vector<std::uint8_t>& bytes) = 0;

    virtual std::vector<ExecutionEvent> consume_events() = 0;

	virtual std::vector<ExecutionEvent> load_file(std::string& string) = 0;

    // Assembles, links and loads `files` (the ENTRY file first, then the order given) at
    // `loadAddress`. Throws std::runtime_error with the diagnostics, memory untouched.
    virtual std::vector<ExecutionEvent> load_files(const std::vector<SourceFile>& files,
                                                   std::uint32_t loadAddress) = 0;

protected:
    MemoryAccessor m_memoryAccessor;
    RegisterAccessor m_registerAccessor;
    architecture::events::InstructionExecutor& m_instructionExecutor;
};
