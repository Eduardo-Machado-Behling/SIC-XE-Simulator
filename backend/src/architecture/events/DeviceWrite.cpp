#include "architecture/events/DeviceWrite.hpp"
#include "architecture/events/BatchSummary.hpp"

namespace architecture::events {

DeviceWrite::DeviceWrite(std::uint8_t device, std::uint8_t byte) : device(device), byte(byte) {}

bool DeviceWrite::mutates() const noexcept { return false; }

void DeviceWrite::commit(EventState&) {}

void DeviceWrite::restore(EventState&) {}

nlohmann::json DeviceWrite::serialize() const {
    return {{"type", "DeviceWrite"}, {"device", device}, {"byte", byte}};
}

void DeviceWrite::summarize(BatchSummary& summary) const {
    summary.events.push_back(serialize());
}

} // namespace architecture::events
