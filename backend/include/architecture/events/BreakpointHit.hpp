#pragma once

#include <cstdint>

#include "architecture/events/IEvent.hpp"

namespace architecture::events {

// A batch of instructions stopped because the PC reached a breakpoint (not yet executed).
class BreakpointHit final : public IEvent {
public:
    explicit BreakpointHit(std::uint32_t address);

    bool mutates() const noexcept override;
    void commit(EventState& state) override;
    void restore(EventState& state) override;
    nlohmann::json serialize() const override;
    void summarize(BatchSummary& summary) const override;

private:
    std::uint32_t address;
};

} // namespace architecture::events
