#include "architecture/events/CpuIdle.hpp"
#include "architecture/events/BatchSummary.hpp"

namespace architecture::events {

bool CpuIdle::mutates() const noexcept { return false; }

void CpuIdle::commit(EventState&) {}

void CpuIdle::restore(EventState&) {}

nlohmann::json CpuIdle::serialize() const {
    return {{"type", "CpuIdle"}};
}

void CpuIdle::summarize(BatchSummary& summary) const {
    summary.events.push_back(serialize());
}

} // namespace architecture::events
