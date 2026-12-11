#include "architecture/events/CpuIdle.hpp"

namespace architecture::events {

bool CpuIdle::mutates() const noexcept { return false; }

void CpuIdle::commit(EventState&) {}

void CpuIdle::restore(EventState&) {}

nlohmann::json CpuIdle::serialize() const {
    return {{"type", "CpuIdle"}};
}

} // namespace architecture::events
