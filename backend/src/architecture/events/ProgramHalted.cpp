#include "architecture/events/ProgramHalted.hpp"

namespace architecture::events {

bool ProgramHalted::mutates() const noexcept { return false; }

void ProgramHalted::commit(EventState&) {}

void ProgramHalted::restore(EventState&) {}

nlohmann::json ProgramHalted::serialize() const {
    return {{"type", "ProgramHalted"}};
}

} // namespace architecture::events
