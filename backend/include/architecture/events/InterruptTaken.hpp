#pragma once

#include <cstdint>

#include "architecture/events/IEvent.hpp"

namespace architecture::events {

// The CPU took an interrupt: it stored the old SW, PC and registers in the class's work area and
// loaded the new SW and PC. The state changes themselves are the usual register and memory writes.
class InterruptTaken final : public IEvent {
public:
    InterruptTaken(std::uint8_t interruptClass, std::uint8_t icode, std::uint32_t from, std::uint32_t to);

    bool mutates() const noexcept override;
    void commit(EventState& state) override;
    void restore(EventState& state) override;
    nlohmann::json serialize() const override;
    void summarize(BatchSummary& summary) const override;

private:
    std::uint8_t interruptClass;
    std::uint8_t icode;
    std::uint32_t from;
    std::uint32_t to;
};

} // namespace architecture::events
