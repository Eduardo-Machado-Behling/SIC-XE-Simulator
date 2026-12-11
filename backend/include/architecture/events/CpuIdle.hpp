#pragma once

#include "architecture/events/IEvent.hpp"

namespace architecture::events {

// The CPU's status word says IDLE: it executes nothing until an I/O interrupt arrives. Sent once per wait.
class CpuIdle final : public IEvent {
public:
    bool mutates() const noexcept override;
    void commit(EventState& state) override;
    void restore(EventState& state) override;
    nlohmann::json serialize() const override;
    void summarize(BatchSummary& summary) const override;
};

} // namespace architecture::events
