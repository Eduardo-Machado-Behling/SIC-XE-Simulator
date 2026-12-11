#pragma once

#include <cstdint>
#include <deque>

#include "architecture/events/InstructionExecutor.hpp"
#include "common/Byte.hpp"

// Beck's devices: F1 is the input, 05 is the output (Fig. 2.5). The input is a queue of bytes
// the client provides; the output leaves the machine as DeviceWrite events.
struct Devices {
    std::deque<byte_t> input;
    architecture::events::InstructionExecutor& events;
};

constexpr std::uint8_t INPUT_DEVICE = 0xF1;
constexpr std::uint8_t OUTPUT_DEVICE = 0x05;
