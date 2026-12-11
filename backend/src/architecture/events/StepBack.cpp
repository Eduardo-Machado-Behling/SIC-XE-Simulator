#include "architecture/events/StepBack.hpp"

#include <utility>

namespace architecture::events {

StepBack::StepBack(nlohmann::json writes) : writes(std::move(writes)) {}

bool StepBack::mutates() const noexcept { return false; }

void StepBack::commit(EventState&) {}

void StepBack::restore(EventState&) {}

nlohmann::json StepBack::serialize() const {
    return {{"type", "StepBack"}, {"writes", writes}};
}

} // namespace architecture::events
