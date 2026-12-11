#include "architecture/events/ProgramHalted.hpp"
#include "architecture/events/BatchSummary.hpp"

namespace architecture::events {

bool ProgramHalted::mutates() const noexcept { return false; }

void ProgramHalted::commit(EventState&) {}

void ProgramHalted::restore(EventState&) {}

nlohmann::json ProgramHalted::serialize() const {
    return {{"type", "ProgramHalted"}};
}

void ProgramHalted::summarize(BatchSummary& summary) const {
    summary.events.push_back(serialize());
}

} // namespace architecture::events
