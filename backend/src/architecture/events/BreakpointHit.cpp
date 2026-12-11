#include "architecture/events/BreakpointHit.hpp"

namespace architecture::events {

BreakpointHit::BreakpointHit(std::uint32_t address) : address(address) {}

bool BreakpointHit::mutates() const noexcept { return false; }

void BreakpointHit::commit(EventState&) {}

void BreakpointHit::restore(EventState&) {}

nlohmann::json BreakpointHit::serialize() const {
    return {{"type", "BreakpointHit"}, {"address", address}};
}

} // namespace architecture::events
