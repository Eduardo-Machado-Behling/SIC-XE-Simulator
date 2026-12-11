#include "architecture/events/BreakpointHit.hpp"
#include "architecture/events/BatchSummary.hpp"

namespace architecture::events {

BreakpointHit::BreakpointHit(std::uint32_t address) : address(address) {}

bool BreakpointHit::mutates() const noexcept { return false; }

void BreakpointHit::commit(EventState&) {}

void BreakpointHit::restore(EventState&) {}

nlohmann::json BreakpointHit::serialize() const {
    return {{"type", "BreakpointHit"}, {"address", address}};
}

void BreakpointHit::summarize(BatchSummary& summary) const {
    summary.events.push_back(serialize());
}

} // namespace architecture::events
