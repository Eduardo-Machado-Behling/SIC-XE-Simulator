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
        , m_registerAccessor(m_registers.getAccessor(m_eventManager)) {}

    const Project& load_project(Project project);

    EventBatch load_file(const std::string& filepath);
    // Links the files (the ENTRY file first, then this order) and loads them at loadAddress.
    EventBatch load_files(const std::vector<std::string>& filepaths, std::uint64_t loadAddress);

    const std::unordered_set<std::string>& ListAvailableArchitectures();
    const ArchitectureInfo* currentInfo();

    void run();
    void stop();
    EventBatch reset();
    EventBatch clear();

    EventBatch step(std::size_t count = 1);

    // Gives the program a line for device F1: the characters as Latin-1 bytes, then X'00'.
    EventBatch input(const std::string& text);

    std::size_t event_count() const noexcept;
    EventBatch event_batch(std::size_t from) const;

    // Undoes the last executed instruction (registers, memory, HALT, a byte RD took).
    EventBatch step_back();

    // Replaces the breakpoints: by file and source line, resolved to addresses the architecture
    // keeps current across loads. Answers {"addresses": [...]}.
    nlohmann::json set_breakpoints(const std::vector<BreakpointSpec>& specs);

private:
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
