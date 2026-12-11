#pragma once

#include "architecture/events/IEvent.hpp"

namespace architecture::events {

// One instruction was undone. `writes` are the restored register and memory writes (value and
// old_value swapped), newest first, so a client applies them like any other events.
class StepBack final : public IEvent {
public:
    explicit StepBack(nlohmann::json writes);

    bool mutates() const noexcept override;
    void commit(EventState& state) override;
    void restore(EventState& state) override;
    nlohmann::json serialize() const override;

private:
    nlohmann::json writes;
};

} // namespace architecture::events
