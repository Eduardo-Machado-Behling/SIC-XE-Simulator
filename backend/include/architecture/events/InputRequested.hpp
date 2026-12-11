#pragma once

#include <cstdint>

#include "architecture/events/IEvent.hpp"

namespace architecture::events {

// An RD is waiting for a byte of `device`, and the input queue is empty.
class InputRequested final : public IEvent {
public:
    explicit InputRequested(std::uint8_t device);

    bool mutates() const noexcept override;
    void commit(EventState& state) override;
    void restore(EventState& state) override;
    nlohmann::json serialize() const override;
    void summarize(BatchSummary& summary) const override;

private:
    std::uint8_t device;
};

} // namespace architecture::events
