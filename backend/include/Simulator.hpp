#pragma once

#include <cstddef>

#include "architecture/ArchitectureManager.hpp"
#include "architecture/events/EventManager.hpp"

#include "memory/Memory.hpp"
#include "memory/Registers.hpp"

#include "project/Project.hpp"

struct EventBatch {
    std::size_t from = 0;
    std::size_t to = 0;
    nlohmann::json events = nlohmann::json::array();

    nlohmann::json serialize() const {
        return {{"from", from}, {"to", to}, {"events", events}};
    }
};

class Simulator {
public:
    Simulator()
        : m_architectureManager("archs")
        , m_eventManager(m_memory, m_registers)
        , m_memoryAccessor(m_memory.getAccessor(m_eventManager))
        , m_registerAccessor(m_registers.getAccessor(m_eventManager)) {
        m_undoLimit = undo_limit_from_environment();
        m_eventManager.set_undo_limit(m_undoLimit);
    }

    // SICXE_UNDO_LIMIT: how many completed instructions Step Back can undo. A whole number, default 100;
    // anything else logs a warning and gives the default. 0 turns Step Back off.
    static std::size_t undo_limit_from_environment();
    std::size_t undo_limit() const noexcept { return m_undoLimit; }

    const Project& load_project(Project project);

    EventBatch load_file(const std::string& filepath);
    // Links the files (the ENTRY file first, then this order) and loads them at loadAddress.
    // With relocateInLinker the linker relocates and the loader is absolute (the variant "ligador-relocador").
    EventBatch load_files(const std::vector<std::string>& filepaths, std::uint64_t loadAddress,
                          bool relocateInLinker = false);

    const std::unordered_set<std::string>& ListAvailableArchitectures();
    const ArchitectureInfo* currentInfo();

    void run();
    void stop();
    EventBatch reset();
    EventBatch clear();

    EventBatch step(std::size_t count = 1);

    // The same batch in its lean form (see BatchSummary), with how many instructions Step Back can undo.
    nlohmann::json step_lean(std::size_t count);
    // The lean form of what changed since `from`: attached to the error of a failed lean batch.
    nlohmann::json lean_since(std::size_t from) const;

    // Gives the program a line for device F1: the characters as Latin-1 bytes, then X'00'.
    EventBatch input(const std::string& text);

    // `device attach <dd> latch|clock`, `detach <dd>`, `set <dd> <hh>` (the text after "device
    // "). Answers {"devices": [{"device", "kind", "value"}]}, the attached list after the command.
    nlohmann::json device(const std::string& args);

    // `poke <hex address> <hex bytes>` (the text after "poke "): writes the bytes into memory with
    // MemoryWrite events. The PPU tool uses it to load a data preset.
    EventBatch poke(const std::string& args);

    std::size_t event_count() const noexcept;
    EventBatch event_batch(std::size_t from) const;

    // Undoes the last executed instruction (registers, memory, HALT, a byte RD took).
    EventBatch step_back();

    // A device signals the CPU (the console, a tool): the I/O interrupt of its channel becomes pending.
    // The answer holds the pending set and the events that changed it.
    nlohmann::json interrupt(std::uint8_t device, unsigned count = 1);

    // The interval timer's time base: it decreases after this many executed instructions.
    EventBatch timer_base(std::uint32_t instructions);

    // Replaces the breakpoints: by file and source line, resolved to addresses the architecture
    // keeps current across loads. Answers {"addresses": [...]}.
    nlohmann::json set_breakpoints(const std::vector<BreakpointSpec>& specs);

private:
    // The answer to a command that changed the log: the events since `from`, then the log is trimmed to the undo limit.
    EventBatch finish(std::size_t from);
    std::size_t m_undoLimit = 100;
    // Step back never undoes events below this event-manager cursor: the load, reset or clear.
    std::size_t m_stepBackFloor = 0;

    Project m_currentProject;
    bool m_hasCurrentProject = false;

    ArchitectureManager m_architectureManager;
    Memory m_memory;
    Registers m_registers;
    architecture::events::EventManager m_eventManager;
    MemoryAccessor m_memoryAccessor;
    RegisterAccessor m_registerAccessor;
};
