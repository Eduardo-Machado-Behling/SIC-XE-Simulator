#include "Simulator.hpp"

#include "architecture/events/StepBack.hpp"

#include <cstdlib>
#include <cstring>
#include <iostream>
#include <stdexcept>
#include <utility>

std::size_t Simulator::undo_limit_from_environment() {
    constexpr std::size_t DEFAULT_LIMIT = 100;
    const char* text = std::getenv("SICXE_UNDO_LIMIT");
    if (text == nullptr || *text == 0)
        return DEFAULT_LIMIT;
    // Digits only, and short enough not to overflow.
    if (std::strlen(text) > 9 || std::strspn(text, "0123456789") != std::strlen(text)) {
        std::cerr << "SICXE_UNDO_LIMIT must be a whole number: using " << DEFAULT_LIMIT << " instead of \"" << text << "\"\n";
        return DEFAULT_LIMIT;
    }
    return static_cast<std::size_t>(std::stoul(text));
}

EventBatch Simulator::finish(std::size_t from) {
    const std::size_t to = m_eventManager.size();
    EventBatch batch{from, to, m_eventManager.events_since(from)};
    m_eventManager.trim();
    return batch;
}

const Project& Simulator::load_project(Project project) {
    m_currentProject = std::move(project);
    m_hasCurrentProject = true;

    // A new project establishes a new simulator-state baseline.
    m_eventManager.clear();
    m_stepBackFloor = 0;
    m_memory.clear();
    m_registers.deallocate_all();

    m_architectureManager.LoadArchitecture(m_currentProject.architecture,
                                           m_memoryAccessor,
                                           m_registerAccessor,
                                           m_eventManager);
    m_memory.resize(m_architectureManager.get()->info().memory.address_space_size);
    m_memory.clear();

    for (auto& reg : m_architectureManager.get()->info().registers) {
        m_registers.allocate(reg.id, reg.name, reg.width);
    }

    m_architectureManager.get()->reset();

    return m_currentProject;
}

EventBatch Simulator::load_file(const std::string& filepath) {
    return load_files({filepath}, 0);
}

EventBatch Simulator::load_files(const std::vector<std::string>& filepaths, std::uint64_t loadAddress) {
    // A Run starts a new program, so undo never reaches back past it; without this
    // the log (with a 1 MiB memory snapshot per Run) only grows.
    m_eventManager.clear();
    m_stepBackFloor = 0;
    const std::size_t from = 0;

    if (!m_hasCurrentProject)
        throw std::runtime_error("No project is loaded");
    if (!m_architectureManager.get())
        throw std::runtime_error("No architecture is loaded");
    if (loadAddress >= m_architectureManager.get()->info().memory.address_space_size)
        throw std::runtime_error("load address out of range");

    std::vector<SourceFile> files;
    for (const std::string& path : filepaths) {
        if (m_currentProject.files.find(path) == m_currentProject.files.end())
            throw std::runtime_error("File not found in the current project: " + path);
        for (const SourceFile& seen : files)
            if (seen.path == path)
                throw std::runtime_error(path + " is listed twice");
        files.push_back({path, m_currentProject.files.at(path)});
    }

    m_architectureManager.get()->load_files(files, static_cast<std::uint32_t>(loadAddress));
    m_stepBackFloor = m_eventManager.cursor();

    const std::size_t to = m_eventManager.size();
    return {from, to, m_eventManager.events_since(from)};
}

const std::unordered_set<std::string>& Simulator::ListAvailableArchitectures() {
    return m_architectureManager.ListAvailableArchitectures();
}

const ArchitectureInfo* Simulator::currentInfo() {
    if (!m_architectureManager.get())
        return nullptr;

    return &m_architectureManager.get()->info();
}

void Simulator::run() {}

EventBatch Simulator::reset() {
    IArchitecture* arch = m_architectureManager.get();

    if (!arch)
        throw std::runtime_error("No architecture is loaded");

    const std::size_t from = m_eventManager.size();
    arch->reset();
    arch->consume_events(); // Drain legacy notifications during migration.
    m_stepBackFloor = m_eventManager.cursor();

    return finish(from);
}

EventBatch Simulator::clear() {
    const std::size_t from = m_eventManager.size();
    if (IArchitecture* arch = m_architectureManager.get()) {
        arch->clear();
    } else {
        m_memoryAccessor.clear();
        m_registers.clear();
    }

    m_stepBackFloor = m_eventManager.cursor();

    return finish(from);
}

EventBatch Simulator::step(std::size_t count) {
    IArchitecture* arch = m_architectureManager.get();

    if (!arch) {
        throw std::runtime_error("No architecture is loaded");
    }

    const std::size_t from = m_eventManager.size();
    arch->step(count);
    arch->consume_events(); // Drain legacy notifications during migration.

    return finish(from);
}

nlohmann::json Simulator::set_breakpoints(const std::vector<BreakpointSpec>& specs) {
    IArchitecture* arch = m_architectureManager.get();

    if (!arch) {
        throw std::runtime_error("No architecture is loaded");
    }

    return {{"addresses", arch->set_breakpoints(specs)}};
}

EventBatch Simulator::step_back() {
    IArchitecture* arch = m_architectureManager.get();

    if (!arch) {
        throw std::runtime_error("No architecture is loaded");
    }

    const std::size_t from = m_eventManager.size();
    nlohmann::json writes = nlohmann::json::array();
    if (!m_eventManager.undo_instruction(m_stepBackFloor, writes))
        throw std::runtime_error("nothing to step back");

    // The StepBack event comes before the preview fetch the architecture adds: a client
    // highlights the last InstructionFetched.
    m_eventManager.execute(std::make_unique<architecture::events::StepBack>(std::move(writes)));
    arch->instruction_undone();
    arch->consume_events(); // Drain legacy notifications during migration.

    return finish(from);
}

nlohmann::json Simulator::step_lean(std::size_t count) {
    IArchitecture* arch = m_architectureManager.get();

    if (!arch) {
        throw std::runtime_error("No architecture is loaded");
    }

    const std::size_t from = m_eventManager.size();
    arch->step(count);
    arch->consume_events(); // Drain legacy notifications during migration.

    nlohmann::json answer = m_eventManager.summarize_since(from);
    m_eventManager.trim();
    answer["undoable"] = m_eventManager.undoable(m_stepBackFloor);
    return answer;
}

nlohmann::json Simulator::lean_since(std::size_t from) const {
    nlohmann::json answer = m_eventManager.summarize_since(from > m_eventManager.size() ? 0 : from);
    answer["undoable"] = m_eventManager.undoable(m_stepBackFloor);
    return answer;
}

std::size_t Simulator::event_count() const noexcept {
    return m_eventManager.size();
}

EventBatch Simulator::event_batch(std::size_t from) const {
    const std::size_t to = m_eventManager.size();
    if (from > to)
        from = 0; // A project load establishes a new event-history baseline.
    return {from, to, m_eventManager.events_since(from)};
}

namespace {

// The code points of UTF-8 text. The WebSocket already checked it is valid JSON text.
std::vector<std::uint32_t> codePoints(const std::string& text) {
    std::vector<std::uint32_t> points;
    for (std::size_t i = 0; i < text.size();) {
        const auto lead = static_cast<unsigned char>(text[i]);
        std::size_t length = 1;
        std::uint32_t point = lead;
        if (lead >= 0xF0) {
            length = 4;
            point = lead & 0x07;
        } else if (lead >= 0xE0) {
            length = 3;
            point = lead & 0x0F;
        } else if (lead >= 0xC0) {
            length = 2;
            point = lead & 0x1F;
        } else if (lead >= 0x80) {
            throw std::runtime_error("input must be valid UTF-8");
        }
        if (i + length > text.size())
            throw std::runtime_error("input must be valid UTF-8");
        for (std::size_t k = 1; k < length; ++k) {
            const auto next = static_cast<unsigned char>(text[i + k]);
            if ((next & 0xC0) != 0x80)
                throw std::runtime_error("input must be valid UTF-8");
            point = (point << 6) | (next & 0x3F);
        }
        points.push_back(point);
        i += length;
    }
    return points;
}

} // namespace

EventBatch Simulator::input(const std::string& text) {
    IArchitecture* arch = m_architectureManager.get();

    if (!arch) {
        throw std::runtime_error("No architecture is loaded");
    }

    std::vector<std::uint8_t> bytes;
    for (const std::uint32_t point : codePoints(text)) {
        if (point > 0xFF)
            throw std::runtime_error("input must be Latin-1");
        bytes.push_back(static_cast<std::uint8_t>(point));
    }
    bytes.push_back(0x00);  // Beck's end of record

    const std::size_t from = m_eventManager.size();
    arch->provide_input(bytes);
    arch->raise_io(0xF1);   // typed input is a signal of device F1 (channel F)

    return finish(from);
}

nlohmann::json Simulator::interrupt(std::uint8_t device) {
    IArchitecture* arch = m_architectureManager.get();

    if (!arch) {
        throw std::runtime_error("No architecture is loaded");
    }

    const std::size_t from = m_eventManager.size();
    const std::uint32_t pending = arch->raise_io(device);
    nlohmann::json answer = {{"pending", pending}, {"events", m_eventManager.events_since(from)}};
    m_eventManager.trim();
    return answer;
}

EventBatch Simulator::timer_base(std::uint32_t instructions) {
    IArchitecture* arch = m_architectureManager.get();

    if (!arch) {
        throw std::runtime_error("No architecture is loaded");
    }

    const std::size_t from = m_eventManager.size();
    arch->set_timer_base(instructions);
    return finish(from);
}
