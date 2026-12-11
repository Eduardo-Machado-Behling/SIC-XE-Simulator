#include "architecture/events/EventManager.hpp"
#include "architecture/events/BatchSummary.hpp"

#include <algorithm>
#include <stdexcept>
#include <utility>

namespace architecture::events {

EventManager::EventManager(::Memory& memory, ::Registers& registers)
    : m_state(memory, registers) {}

IEvent& EventManager::at(std::size_t position) const {
    return *m_history[m_execution_order[position - m_orderBase] - m_historyBase];
}

void EventManager::execute(std::unique_ptr<IEvent> event) {
    if (!event) {
        throw std::invalid_argument("EventManager cannot execute a null event");
    }

    event->commit(m_state);

    // A new command after undo replaces the active redo path; its events stay in the log until they
    // age out, but the instructions after the cursor are gone.
    m_execution_order.resize(m_cursor - m_orderBase);
    while (!m_instructionStarts.empty() && m_instructionStarts.back() >= m_cursor)
        m_instructionStarts.pop_back();
    if (m_openStart && *m_openStart >= m_cursor)
        m_openStart.reset();

    if (event->starts_instruction())
        m_openStart = m_cursor;
    if (event->ends_instruction() && m_openStart) {
        m_instructionStarts.push_back(*m_openStart);
        m_openStart.reset();
    }

    m_history.push_back(std::move(event));
    m_execution_order.push_back(m_historyBase + m_history.size() - 1);
    m_cursor = m_orderBase + m_execution_order.size();
}

void EventManager::commit(std::unique_ptr<IEvent> event) {
    execute(std::move(event));
}

bool EventManager::undo() {
    while (m_cursor > m_orderBase) {
        const std::size_t position = m_cursor - 1;
        IEvent& event = at(position);
        m_cursor = position;
        if (event.mutates()) {
            event.restore(m_state);
            rebuild_instruction_starts();
            return true;
        }
    }
    rebuild_instruction_starts();
    return false;
}

bool EventManager::undo_instruction(std::size_t floor, nlohmann::json& writes) {
    floor = std::max(floor, m_orderBase);

    // The last executed instruction, then the fetch that started it.
    std::size_t end = m_cursor;
    while (end > floor && !at(end - 1).ends_instruction())
        --end;
    if (end <= floor)
        return false;
    std::size_t start = end - 1;
    while (start > floor && !at(start - 1).starts_instruction())
        --start;
    if (start <= floor)
        return false;
    --start;

    // Check every write before restoring any, so a logic error leaves the state alone.
    nlohmann::json inverse = nlohmann::json::array();
    for (std::size_t i = m_cursor; i > start; --i) {
        IEvent& event = at(i - 1);
        if (!event.mutates())
            continue;
        nlohmann::json write = event.serialize();
        if (!write.contains("old_value") || !write.contains("value"))
            throw std::logic_error("A mutating event must keep its old value to be undone");
        write["value"].swap(write["old_value"]);
        inverse.push_back(std::move(write));
    }

    for (std::size_t i = m_cursor; i > start; --i) {
        IEvent& event = at(i - 1);
        if (event.mutates())
            event.restore(m_state);
    }
    m_cursor = start;
    while (!m_instructionStarts.empty() && m_instructionStarts.back() >= start)
        m_instructionStarts.pop_back();
    if (m_openStart && *m_openStart >= start)
        m_openStart.reset();
    for (auto& write : inverse)
        writes.push_back(std::move(write));
    return true;
}

bool EventManager::redo() {
    while (m_cursor < m_orderBase + m_execution_order.size()) {
        IEvent& event = at(m_cursor);
        if (!event.mutates()) {
            ++m_cursor;
            continue;
        }

        event.commit(m_state);
        ++m_cursor;
        rebuild_instruction_starts();
        return true;
    }
    return false;
}

// The instruction starts of the active path before the cursor: needed only after undo() and redo(),
// which move the cursor one event at a time.
void EventManager::rebuild_instruction_starts() {
    m_instructionStarts.clear();
    m_openStart.reset();
    for (std::size_t position = m_orderBase; position < m_cursor; ++position) {
        const IEvent& event = at(position);
        if (event.starts_instruction())
            m_openStart = position;
        if (event.ends_instruction() && m_openStart) {
            m_instructionStarts.push_back(*m_openStart);
            m_openStart.reset();
        }
    }
}

nlohmann::json EventManager::events_since(std::size_t index) const {
    if (index > size()) {
        throw std::out_of_range("Event history cursor is out of range");
    }

    auto result = nlohmann::json::array();
    for (std::size_t i = std::max(index, m_historyBase) - m_historyBase; i < m_history.size(); ++i) {
        result.push_back(m_history[i]->serialize());
    }
    return result;
}

nlohmann::json EventManager::summarize_since(std::size_t index) const {
    if (index > size()) {
        throw std::out_of_range("Event history cursor is out of range");
    }

    BatchSummary summary;
    for (std::size_t i = std::max(index, m_historyBase) - m_historyBase; i < m_history.size(); ++i)
        m_history[i]->summarize(summary);
    return summary.to_json();
}

std::size_t EventManager::undoable(std::size_t floor) const {
    floor = std::max(floor, m_orderBase);
    const auto first = std::lower_bound(m_instructionStarts.begin(), m_instructionStarts.end(), floor);
    const std::size_t count = static_cast<std::size_t>(m_instructionStarts.end() - first);
    return std::min(count, m_undoLimit);
}

std::size_t EventManager::size() const noexcept { return m_historyBase + m_history.size(); }

std::size_t EventManager::cursor() const noexcept { return m_cursor; }

std::size_t EventManager::retained() const noexcept { return m_history.size(); }

bool EventManager::can_undo() const noexcept {
    for (std::size_t i = m_cursor; i > m_orderBase; --i) {
        if (at(i - 1).mutates()) {
            return true;
        }
    }
    return false;
}

bool EventManager::can_redo() const noexcept {
    for (std::size_t i = m_cursor; i < m_orderBase + m_execution_order.size(); ++i) {
        if (at(i).mutates()) {
            return true;
        }
    }
    return false;
}

void EventManager::clear() noexcept {
    m_history.clear();
    m_execution_order.clear();
    m_instructionStarts.clear();
    m_openStart.reset();
    m_historyBase = 0;
    m_orderBase = 0;
    m_cursor = 0;
}

void EventManager::set_undo_limit(std::size_t instructions) noexcept { m_undoLimit = instructions; }

std::size_t EventManager::undo_limit() const noexcept { return m_undoLimit; }

void EventManager::trim() {
    if (m_undoLimit == UNLIMITED || m_instructionStarts.size() <= m_undoLimit)
        return;

    // Past the limit: the oldest instructions go. What is kept starts at the first event of the oldest
    // instruction still undoable (with a limit of 0, at the cursor: no instruction at all).
    while (m_instructionStarts.size() > m_undoLimit)
        m_instructionStarts.pop_front();
    const std::size_t boundary = m_instructionStarts.empty() ? m_cursor : m_instructionStarts.front();

    const std::size_t drop = std::min(boundary, m_orderBase + m_execution_order.size()) - m_orderBase;
    m_execution_order.erase(m_execution_order.begin(), m_execution_order.begin() + static_cast<std::ptrdiff_t>(drop));
    m_orderBase += drop;

    // The log goes up to the oldest event the active path keeps: older events of abandoned paths go too.
    const std::size_t keepFrom = m_execution_order.empty() ? size() : m_execution_order.front();
    const std::size_t dropHistory = keepFrom - m_historyBase;
    m_history.erase(m_history.begin(), m_history.begin() + static_cast<std::ptrdiff_t>(dropHistory));
    m_historyBase = keepFrom;
}

} // namespace architecture::events
