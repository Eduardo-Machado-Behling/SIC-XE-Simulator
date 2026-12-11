#pragma once

#include <cstddef>
#include <cstdint>
#include <map>
#include <string>
#include <vector>

#include "common/Byte.hpp"
#include "pch/JSON.hpp"

namespace architecture::events {

// What a lean batch tells a client, built from the events of the batch without serialising each one:
// the final value of every register that changed, the memory written (coalesced), and only the events
// a client acts on. Each event adds itself in IEvent::summarize.
struct BatchSummary {
    std::size_t executed = 0;
    std::map<std::string, std::vector<byte_t>> registers;      // final values
    std::map<std::string, std::vector<byte_t>> firstValues;    // before the batch, to drop what came back
    std::map<std::uint64_t, byte_t> memory;                    // final bytes written
    nlohmann::json events = nlohmann::json::array();           // output, interrupts, stops...
    nlohmann::json preview;                                    // the last preview fetch; null: none

    // {"lean": true, "executed", "registers", "memory": [[address, [bytes]]...], "events"}.
    nlohmann::json to_json() const;
};

} // namespace architecture::events
