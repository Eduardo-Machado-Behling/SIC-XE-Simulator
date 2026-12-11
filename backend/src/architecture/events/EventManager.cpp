#include "architecture/events/EventManager.hpp"

#include <stdexcept>
#include <utility>

namespace architecture::events {

EventManager::EventManager(::Memory& memory, ::Registers& registers)
    : m_state(memory, registers) {}

void EventManager::execute(std::unique_ptr<IEvent> event) {
    if (!event) {
        throw std::invalid_argument("EventManager cannot execute a null event");
    }

    event->commit(m_state);

    // Keep every event in the append-only log. A new command after undo
    // replaces only the active redo path, not the recorded history.
    m_execution_order.resize(m_cursor);
    m_history.push_back(std::move(event));
    m_execution_order.push_back(m_history.size() - 1);
    m_cursor = m_execution_order.size();
}

void EventManager::commit(std::unique_ptr<IEvent> event) {
    execute(std::move(event));
}

bool EventManager::undo() {
    while (m_cursor > 0) {
        const std::size_t order_index = m_cursor - 1;
        IEvent& event = *m_history[m_execution_order[order_index]];
        if (!event.mutates()) {
            m_cursor = order_index;
            continue;
        }

        event.restore(m_state);
        m_cursor = order_index;
        return true;
    }
    return false;
}

bool EventManager::undo_instruction(std::size_t floor, nlohmann::json& writes) {
    const auto at = [this](std::size_t position) -> IEvent& { return *m_history[m_execution_order[position]]; };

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
    for (auto& write : inverse)
        writes.push_back(std::move(write));
    return true;
}

bool EventManager::redo() {
    while (m_cursor < m_execution_order.size()) {
        IEvent& event = *m_history[m_execution_order[m_cursor]];
        if (!event.mutates()) {
            ++m_cursor;
            continue;
        }

        event.commit(m_state);
        ++m_cursor;
        return true;
    }
    return false;
}

nlohmann::json EventManager::events_since(std::size_t index) const {
    if (index > m_history.size()) {
        throw std::out_of_range("Event history cursor is out of range");
    }

    auto result = nlohmann::json::array();
    for (std::size_t i = index; i < m_history.size(); ++i) {
        result.push_back(m_history[i]->serialize());
    }
    return result;
}

std::size_t EventManager::size() const noexcept { return m_history.size(); }

std::size_t EventManager::cursor() const noexcept { return m_cursor; }

bool EventManager::can_undo() const noexcept {
    for (std::size_t i = m_cursor; i > 0; --i) {
        if (m_history[m_execution_order[i - 1]]->mutates()) {
            return true;
        }
    }
    return false;
}

bool EventManager::can_redo() const noexcept {
    for (std::size_t i = m_cursor; i < m_execution_order.size(); ++i) {
        if (m_history[m_execution_order[i]]->mutates()) {
            return true;
        }
    }
    return false;
}

void EventManager::clear() noexcept {
    m_history.clear();
    m_execution_order.clear();
    m_cursor = 0;
}

} // namespace architecture::events
