#include "architecture/events/BatchSummary.hpp"

namespace architecture::events {

nlohmann::json BatchSummary::to_json() const {
    nlohmann::json changed = nlohmann::json::object();
    for (const auto& [name, value] : registers) {
        const auto first = firstValues.find(name);
        if (first == firstValues.end() || first->second != value)
            changed[name] = value;
    }

    // Adjacent bytes become one range; the map is sorted, so one pass does it.
    nlohmann::json ranges = nlohmann::json::array();
    for (auto it = memory.begin(); it != memory.end();) {
        const std::uint64_t start = it->first;
        std::vector<byte_t> bytes;
        std::uint64_t next = start;
        for (; it != memory.end() && it->first == next; ++it, ++next)
            bytes.push_back(it->second);
        ranges.push_back(nlohmann::json::array({start, bytes}));
    }

    nlohmann::json listed = events;
    if (!preview.is_null())
        listed.push_back(preview);

    return {{"lean", true}, {"executed", executed}, {"registers", changed}, {"memory", ranges}, {"events", listed}};
}

} // namespace architecture::events
