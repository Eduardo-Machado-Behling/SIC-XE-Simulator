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

    // TODO:
    //  Delta unstep();

    // void add_breakpoint(Address address);
    // void remove_breakpoint(Address address);

private:
    Project m_currentProject;
    bool m_hasCurrentProject = false;

    ArchitectureManager m_architectureManager;
    Memory m_memory;
    Registers m_registers;
    architecture::events::EventManager m_eventManager;
    MemoryAccessor m_memoryAccessor;
    RegisterAccessor m_registerAccessor;
};
