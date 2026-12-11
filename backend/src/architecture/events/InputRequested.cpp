#include "architecture/events/InputRequested.hpp"
#include "architecture/events/BatchSummary.hpp"

namespace architecture::events {

InputRequested::InputRequested(std::uint8_t device) : device(device) {}

bool InputRequested::mutates() const noexcept { return false; }

void InputRequested::commit(EventState&) {}

void InputRequested::restore(EventState&) {}

nlohmann::json InputRequested::serialize() const {
    return {{"type", "InputRequested"}, {"device", device}};
}

void InputRequested::summarize(BatchSummary& summary) const {
    summary.events.push_back(serialize());
}

} // namespace architecture::events
