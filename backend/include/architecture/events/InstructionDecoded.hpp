#pragma once

#include <functional>

#include "architecture/events/IEvent.hpp"

namespace architecture::events {

class InstructionDecoded final : public IEvent {
public:
    // `build` makes the details when they are asked for; most runs never ask.
    explicit InstructionDecoded(std::function<nlohmann::json()> build);

    bool mutates() const noexcept override;
    void commit(EventState& state) override;
    void restore(EventState& state) override;
    nlohmann::json serialize() const override;

private:
    std::function<nlohmann::json()> build;
};

} // namespace architecture::events
