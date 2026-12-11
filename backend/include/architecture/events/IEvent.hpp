#pragma once

#include "pch/JSON.hpp"
#include "architecture/events/EventState.hpp"

namespace architecture::events {

struct BatchSummary;

struct IEvent {
    virtual ~IEvent();

    virtual bool mutates() const noexcept = 0;
    virtual void commit(EventState& state) = 0;
    virtual void restore(EventState& state) = 0;
    virtual nlohmann::json serialize() const = 0;

    // Step back undoes one instruction: it starts at a (non-preview) fetch and ends at its execution.
    // Virtual calls rather than dynamic_cast: the DLL creates these objects.
    virtual bool starts_instruction() const noexcept { return false; }
    virtual bool ends_instruction() const noexcept { return false; }

    // A lean batch tells a client the final values, not each event: an event adds what it changed or, for
    // the ones a client acts on, itself. The default adds nothing (reads, decodes, fetches).
    virtual void summarize(BatchSummary&) const {}
};

} // namespace architecture::events
