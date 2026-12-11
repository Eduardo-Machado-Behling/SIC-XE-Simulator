#pragma once

#include <cstddef>
#include <deque>
#include <limits>
#include <memory>
#include <optional>

#include "architecture/events/IEvent.hpp"
#include "architecture/events/InstructionExecutor.hpp"

namespace architecture::events {

class EventManager final : public InstructionExecutor {
public:
    // No limit: the log keeps everything until the owner sets one.
    static constexpr std::size_t UNLIMITED = std::numeric_limits<std::size_t>::max();

    EventManager(::Memory& memory, ::Registers& registers);

    void execute(std::unique_ptr<IEvent> event) override;
    void commit(std::unique_ptr<IEvent> event);
    bool undo();
    bool redo();

    // Undoes one completed instruction on the active path, never reaching below `floor` (a cursor()
    // value) or below what the log still holds. `writes` gets the inverse of each restored write,
    // newest first. False: nothing to undo.
    bool undo_instruction(std::size_t floor, nlohmann::json& writes);

    // The events from global position `index` on. Positions are counters of every event ever
    // logged since the last clear(): trimmed events keep their numbers, and an index below the oldest
    // retained event starts from that one.
    nlohmann::json events_since(std::size_t index = 0) const;

    // The lean form of the events from `index` on (see BatchSummary).
    nlohmann::json summarize_since(std::size_t index) const;

    // How many completed instructions Step Back can undo from here, never reaching below `floor`.
    std::size_t undoable(std::size_t floor) const;

    std::size_t size() const noexcept;        // the next global position of the log
    std::size_t cursor() const noexcept;      // the global position in the active path
    std::size_t retained() const noexcept;    // events the log holds in memory
    bool can_undo() const noexcept;
    bool can_redo() const noexcept;
    void clear() noexcept;

    // Step Back can undo the last `instructions` completed instructions; trim() drops the older ones.
    void set_undo_limit(std::size_t instructions) noexcept;
    std::size_t undo_limit() const noexcept;

    // Drops the events older than the last undo_limit() completed instructions (an interrupt entry
    // belongs to the instruction before it), and the abandoned redo paths older than that. Call it when
    // a command is answered: a batch is read with events_since() before it is trimmed.
    void trim();

private:
    IEvent& at(std::size_t position) const;
    void rebuild_instruction_starts();

    SimulatorEventState m_state;
    // The event log. Events from superseded redo paths stay until they age out of the window.
    std::deque<std::unique_ptr<IEvent>> m_history;
    std::size_t m_historyBase = 0;   // global index of m_history.front()
    // The active undo/redo path: global history indices, in order.
    std::deque<std::size_t> m_execution_order;
    std::size_t m_orderBase = 0;     // global position of m_execution_order.front()
    // Number of positions of the active path currently represented in simulator state.
    std::size_t m_cursor = 0;

    // The global position of the first event of each completed instruction on the active path.
    std::deque<std::size_t> m_instructionStarts;
    std::optional<std::size_t> m_openStart;   // an instruction that has started and not yet finished
    std::size_t m_undoLimit = UNLIMITED;
};

} // namespace architecture::events
