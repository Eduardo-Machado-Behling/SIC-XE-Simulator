#include "architecture/events/InstructionDecoded.hpp"

#include <utility>

namespace architecture::events {

InstructionDecoded::InstructionDecoded(std::function<nlohmann::json()> build)
    : build(std::move(build)) {}

bool InstructionDecoded::mutates() const noexcept { return false; }

void InstructionDecoded::commit(EventState&) {}

void InstructionDecoded::restore(EventState&) {}

nlohmann::json InstructionDecoded::serialize() const {
    return {{"type", "InstructionDecoded"}, {"details", build()}};
}

} // namespace architecture::events
