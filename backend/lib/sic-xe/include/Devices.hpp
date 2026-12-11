#pragma once

#include <cstdint>
#include <cstddef>
#include <deque>
#include <map>
#include <utility>
#include <vector>

#include "architecture/events/InstructionExecutor.hpp"
#include "common/Byte.hpp"

// Beck's devices: F1 is the input, 05 is the output (Fig. 2.5). The input is a queue of bytes
// the client provides; the output leaves the machine as DeviceWrite events.
// A device the client attached (the `device` command): a latch holds a byte the client sets,
// a clock reads 0. Both are always ready, so RD never waits on them.
struct AttachedDevice {
    enum class Kind { Latch, Clock } kind = Kind::Latch;
    byte_t value = 0;
};

struct Devices {
    std::deque<byte_t> input;
    architecture::events::InstructionExecutor& events;
    std::map<std::uint8_t, AttachedDevice> attached;
    // Instructions completed since the load, and the input bytes RD took, as (instruction index, byte):
    // stepping back over an RD puts its byte back.
    std::size_t executed = 0;
    std::vector<std::pair<std::size_t, byte_t>> consumed;
};

constexpr std::uint8_t INPUT_DEVICE = 0xF1;
constexpr std::uint8_t OUTPUT_DEVICE = 0x05;
