#pragma once

#include <cstdint>
#include <optional>
#include <stdexcept>
#include <string>

// Beck's interrupt model (System Software, 6.2.1 and Appendix C), the parts that do not need the CPU.
//
// Status word SW, bit 0 the most significant bit of the 24-bit word:
//   MODE bit 0, IDLE bit 1, ID bits 2-5, CC bits 6-7, MASK bits 8-11 (I..IV), ICODE bits 16-23.
namespace interrupts {

constexpr std::uint32_t SW_MODE = 0x800000;   // 1 = supervisor
constexpr std::uint32_t SW_IDLE = 0x400000;   // 1 = idle
constexpr std::uint32_t SW_ICODE = 0x0000FF;

enum class Class : std::uint8_t { Svc = 1, Program = 2, Timer = 3, Io = 4 };

constexpr std::uint32_t mask_bit(Class c) { return 0x008000u >> (static_cast<unsigned>(c) - 1); }
constexpr std::uint32_t work_area(Class c) { return 0x100u + 0x30u * (static_cast<unsigned>(c) - 1); }

// Offsets in a work area: new SW, new PC, old SW, old PC, then A X L B S T (3 bytes) and F (6).
constexpr std::uint32_t NEW_SW = 0, NEW_PC = 3, OLD_SW = 6, OLD_PC = 9;
constexpr std::uint32_t CONTEXT_BYTES = 30;   // old SW, old PC and the registers: what LPS loads

// The PEND register: one bit per pending cause.
//   class I 0x01 (its service number in bits 4-7), class II 0x02, class III 0x04,
//   I/O channel c (0-F) 0x100 << c.
constexpr std::uint32_t PEND_SVC = 0x01;
constexpr std::uint32_t PEND_SVC_CODE = 0xF0;
constexpr std::uint32_t PEND_TIMER = 0x04;
constexpr std::uint32_t pend_io(unsigned channel) { return 0x100u << channel; }

// The interrupt to take next at an instruction boundary, if any is pending and unmasked.
struct Pending {
    Class cls;
    std::uint8_t icode;
    std::uint32_t clears;   // the PEND bits it consumes
};
// An idle CPU is woken by an I/O interrupt only: the timer does not run while idle, and a service call
// or a program fault needs an instruction.
std::optional<Pending> next_pending(std::uint32_t sw, std::uint32_t pend);

// A program interrupt (class II): code 00 illegal instruction, 01 privileged instruction in user mode,
// 02 address out of range, 04 division by zero. When class II is masked the simulator reports it as
// an error with this message, exactly as it did before interrupts existed.
struct ProgramInterrupt : std::runtime_error {
    ProgramInterrupt(std::uint8_t code, const std::string& message) : std::runtime_error(message), code(code) {}
    std::uint8_t code;
};

} // namespace interrupts
