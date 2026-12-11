#pragma once

#include "architecture/events/IEvent.hpp"

namespace architecture::events {

// Reported once, when the program executes HALT.
class ProgramHalted final : public IEvent {
public:
    bool mutates() const noexcept override;
    void commit(EventState& state) override;
    void restore(EventState& state) override;
    nlohmann::json serialize() const override;
    void summarize(BatchSummary& summary) const override;
};

} // namespace architecture::events
