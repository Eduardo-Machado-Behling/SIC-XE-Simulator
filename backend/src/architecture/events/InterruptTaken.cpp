#include "architecture/events/InterruptTaken.hpp"
#include "architecture/events/BatchSummary.hpp"

namespace architecture::events {

InterruptTaken::InterruptTaken(std::uint8_t interruptClass, std::uint8_t icode, std::uint32_t from, std::uint32_t to)
    : interruptClass(interruptClass), icode(icode), from(from), to(to) {}

bool InterruptTaken::mutates() const noexcept { return false; }

void InterruptTaken::commit(EventState&) {}

void InterruptTaken::restore(EventState&) {}

nlohmann::json InterruptTaken::serialize() const {
    return {{"type", "InterruptTaken"}, {"class", interruptClass}, {"icode", icode}, {"from", from}, {"to", to}};
}

void InterruptTaken::summarize(BatchSummary& summary) const {
    summary.events.push_back(serialize());
}

} // namespace architecture::events
