#include "architecture/events/InputRequested.hpp"

namespace architecture::events {

InputRequested::InputRequested(std::uint8_t device) : device(device) {}

bool InputRequested::mutates() const noexcept { return false; }

void InputRequested::commit(EventState&) {}

void InputRequested::restore(EventState&) {}

nlohmann::json InputRequested::serialize() const {
    return {{"type", "InputRequested"}, {"device", device}};
}

} // namespace architecture::events
