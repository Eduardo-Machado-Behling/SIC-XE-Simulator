#pragma once

#include <cstdint>

#include "architecture/events/IEvent.hpp"

namespace architecture::events {

// A WD sent one byte to an output device.
class DeviceWrite final : public IEvent {
public:
    DeviceWrite(std::uint8_t device, std::uint8_t byte);

    bool mutates() const noexcept override;
    void commit(EventState& state) override;
    void restore(EventState& state) override;
    nlohmann::json serialize() const override;
    void summarize(BatchSummary& summary) const override;

private:
    std::uint8_t device;
    std::uint8_t byte;
};

} // namespace architecture::events
