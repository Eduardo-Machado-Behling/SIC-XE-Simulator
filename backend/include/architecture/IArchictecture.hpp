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

// Breakpoints by file and source line: the lines of `file` (of its assembly text) whose first
// instruction the run must stop before.
struct BreakpointSpec {
    std::string file;
    std::vector<std::size_t> lines;
};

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

    // Stores the specs, resolves them to instruction addresses (the lowest of each spec) and
    // returns those, ascending. The architecture resolves them again after every load.
    virtual std::vector<std::uint32_t> set_breakpoints(const std::vector<BreakpointSpec>& specs) = 0;

    // Queues bytes for the input device; RD reads them in order.
    virtual void provide_input(const std::vector<std::uint8_t>& bytes) = 0;

    // A device signals the CPU: the I/O interrupt of its channel (the high hex digit of its number)
    // becomes pending, and is taken at the next instruction boundary if class IV is unmasked.
    // Returns the pending set after the signal (the architecture's own bit layout).
    virtual std::uint32_t raise_io(std::uint8_t device) = 0;

    // The interval timer decreases by 1 after every `n` executed instructions (its "millisecond").
    virtual void set_timer_base(std::uint32_t n) = 0;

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
