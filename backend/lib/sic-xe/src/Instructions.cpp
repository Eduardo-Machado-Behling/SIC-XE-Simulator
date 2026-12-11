#include "Instructions.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

#include "DecodedInstruction.hpp"
#include "Devices.hpp"
#include "Interrupts.hpp"
#include "architecture/events/DeviceWrite.hpp"
#include "memory/MemoryAccessor.hpp"
#include "memory/RegisterAccessor.hpp"
#include "operands/AddressOperand.hpp"
#include "operands/NoneOperand.hpp"
#include "operands/RegisterOperand.hpp"
#include "operands/RegisterValueOperand.hpp"
#include "operands/RegistersOperand.hpp"
#include "operands/ValueOperand.hpp"

namespace {

constexpr std::uint32_t WORD_MASK = 0xFFFFFF;
// CC is bits 6-7 of SW (Beck, Appendix C), the two low bits of its first byte.
constexpr std::uint8_t CC_MASK = 0x03;
constexpr std::uint8_t CC_LESS = 0x00;
constexpr std::uint8_t CC_EQUAL = 0x01;
constexpr std::uint8_t CC_GREATER = 0x02;

Word read_register(RegisterAccessor& registers, const char* name) {
    return Word::from_bytes(registers.read(name));
}

void write_register(RegisterAccessor& registers, const char* name, Word value) {
    registers.write(name, value.to_bytes());
}

const char* register_name(RegisterID id) {
    switch (id) {
        case 0: return "A";
        case 1: return "X";
        case 2: return "L";
        case 3: return "B";
        case 4: return "S";
        case 5: return "T";
        case 6: return "F";
        case 8: return "PC";
        case 9: return "SW";
        default: throw std::invalid_argument("Invalid or unsupported SIC/XE register number");
    }
}

Word read_register(RegisterAccessor& registers, RegisterID id) {
    return read_register(registers, register_name(id));
}

void write_register(RegisterAccessor& registers, RegisterID id, Word value) {
    write_register(registers, register_name(id), value);
}

void set_condition_code(RegisterAccessor& registers, std::uint8_t code) {
    auto status = registers.read("SW");
    status[0] = static_cast<byte_t>((status[0] & ~CC_MASK) | code);
    registers.write("SW", status);
}

std::uint8_t condition_code(RegisterAccessor& registers) {
    return static_cast<std::uint8_t>(registers.read("SW")[0] & CC_MASK);
}

void compare(RegisterAccessor& registers, Word lhs, Word rhs) {
    const auto left = lhs.as_signed();
    const auto right = rhs.as_signed();
    set_condition_code(registers, left < right ? CC_LESS : left > right ? CC_GREATER : CC_EQUAL);
}

void store_register(MemoryAccessor& memory,
                    RegisterAccessor& registers,
                    Word address,
                    const char* name) {
    memory.write(address.as_unsigned(), registers.read(name));
}

void store_byte(MemoryAccessor& memory, Word address, byte_t value) {
    memory.write(address.as_unsigned(), std::vector<byte_t>{value});
}

Word incremented(Word value) {
    return Word((value.as_unsigned() + 1) & WORD_MASK);
}

} // namespace

#define DEFINE_UNIMPLEMENTED_INSTRUCTION(__name, __operand)                                        \
    bool __name::execute(ExecutionContext&, __operand) const {                                    \
        throw UnimplementedInstruction(#__name);                                                   \
    }

bool AddInstruction::execute(ExecutionContext& context, ValueOperand operand) const {
    const auto lhs = read_register(context.registers, "A").as_signed();
    write_register(context.registers, "A", Word(lhs + operand.value.as_signed()));
    return true;
}

bool AddRInstruction::execute(ExecutionContext& context, RegistersOperand operand) const {
    const auto lhs = read_register(context.registers, operand.r2).as_signed();
    const auto rhs = read_register(context.registers, operand.r1).as_signed();
    write_register(context.registers, operand.r2, Word(lhs + rhs));
    return true;
}

bool AndInstruction::execute(ExecutionContext& context, ValueOperand operand) const {
    const auto result = read_register(context.registers, "A").as_unsigned() &
                        operand.value.as_unsigned();
    write_register(context.registers, "A", Word(result));
    return true;
}

bool ClearInstruction::execute(ExecutionContext& context, RegisterOperand operand) const {
    auto bytes = context.registers.read(register_name(operand.r1));
    std::fill(bytes.begin(), bytes.end(), 0);
    context.registers.write(register_name(operand.r1), bytes);
    return true;
}

bool CompInstruction::execute(ExecutionContext& context, ValueOperand operand) const {
    compare(context.registers, read_register(context.registers, "A"), operand.value);
    return true;
}

bool CompRInstruction::execute(ExecutionContext& context, RegistersOperand operand) const {
    compare(context.registers, read_register(context.registers, operand.r1),
            read_register(context.registers, operand.r2));
    return true;
}

bool DivInstruction::execute(ExecutionContext& context, ValueOperand operand) const {
    const auto divisor = operand.value.as_signed();
    if (divisor == 0) throw interrupts::ProgramInterrupt(4, "SIC/XE integer division by zero");
    const auto dividend = read_register(context.registers, "A").as_signed();
    write_register(context.registers, "A", Word(dividend / divisor));
    return true;
}

bool DivRInstruction::execute(ExecutionContext& context, RegistersOperand operand) const {
    const auto divisor = read_register(context.registers, operand.r1).as_signed();
    if (divisor == 0) throw interrupts::ProgramInterrupt(4, "SIC/XE register division by zero");
    const auto dividend = read_register(context.registers, operand.r2).as_signed();
    write_register(context.registers, operand.r2, Word(dividend / divisor));
    return true;
}

bool JInstruction::execute(ExecutionContext& context, AddressOperand operand) const {
    write_register(context.registers, "PC", operand.address);
    return true;
}

bool JeqInstruction::execute(ExecutionContext& context, AddressOperand operand) const {
    if (condition_code(context.registers) == CC_EQUAL)
        write_register(context.registers, "PC", operand.address);
    return true;
}

bool JgtInstruction::execute(ExecutionContext& context, AddressOperand operand) const {
    if (condition_code(context.registers) == CC_GREATER)
        write_register(context.registers, "PC", operand.address);
    return true;
}

bool JltInstruction::execute(ExecutionContext& context, AddressOperand operand) const {
    if (condition_code(context.registers) == CC_LESS)
        write_register(context.registers, "PC", operand.address);
    return true;
}

bool JsubInstruction::execute(ExecutionContext& context, AddressOperand operand) const {
    // DecodedInstruction advances PC before dispatch, so PC is the return address.
    write_register(context.registers, "L", read_register(context.registers, "PC"));
    write_register(context.registers, "PC", operand.address);
    return true;
}

bool LdaInstruction::execute(ExecutionContext& context, ValueOperand operand) const {
    write_register(context.registers, "A", operand.value);
    return true;
}

bool LdbInstruction::execute(ExecutionContext& context, ValueOperand operand) const {
    write_register(context.registers, "B", operand.value);
    return true;
}

bool LdchInstruction::execute(ExecutionContext& context, ValueOperand operand) const {
    auto accumulator = read_register(context.registers, "A").to_bytes();
    accumulator.back() = static_cast<byte_t>(operand.value.as_unsigned() & 0xFF);
    context.registers.write("A", accumulator);
    return true;
}

bool LdlInstruction::execute(ExecutionContext& context, ValueOperand operand) const {
    write_register(context.registers, "L", operand.value);
    return true;
}

bool LdsInstruction::execute(ExecutionContext& context, ValueOperand operand) const {
    write_register(context.registers, "S", operand.value);
    return true;
}

bool LdtInstruction::execute(ExecutionContext& context, ValueOperand operand) const {
    write_register(context.registers, "T", operand.value);
    return true;
}

bool LdxInstruction::execute(ExecutionContext& context, ValueOperand operand) const {
    write_register(context.registers, "X", operand.value);
    return true;
}

bool MulInstruction::execute(ExecutionContext& context, ValueOperand operand) const {
    const auto lhs = read_register(context.registers, "A").as_signed();
    const auto rhs = operand.value.as_signed();
    const auto result = static_cast<std::int64_t>(lhs) * rhs;
    write_register(context.registers, "A", Word(static_cast<std::uint32_t>(result)));
    return true;
}

bool MulRInstruction::execute(ExecutionContext& context, RegistersOperand operand) const {
    const auto lhs = read_register(context.registers, operand.r2).as_signed();
    const auto rhs = read_register(context.registers, operand.r1).as_signed();
    const auto result = static_cast<std::int64_t>(lhs) * rhs;
    write_register(context.registers, operand.r2, Word(static_cast<std::uint32_t>(result)));
    return true;
}

bool OrInstruction::execute(ExecutionContext& context, ValueOperand operand) const {
    const auto result = read_register(context.registers, "A").as_unsigned() |
                        operand.value.as_unsigned();
    write_register(context.registers, "A", Word(result));
    return true;
}

bool RmoInstruction::execute(ExecutionContext& context, RegistersOperand operand) const {
    const auto& source = context.registers.read(register_name(operand.r1));
    const auto& destination = context.registers.read(register_name(operand.r2));
    std::vector<byte_t> value(destination.size(), 0);
    const auto copied = std::min(source.size(), destination.size());
    std::copy(source.end() - static_cast<std::ptrdiff_t>(copied), source.end(),
              value.end() - static_cast<std::ptrdiff_t>(copied));
    context.registers.write(register_name(operand.r2), value);
    return true;
}

bool RsubInstruction::execute(ExecutionContext& context, NoneOperand) const {
    write_register(context.registers, "PC", read_register(context.registers, "L"));
    return true;
}

bool HaltInstruction::execute(ExecutionContext&, NoneOperand) const {
    // SICXE::step observes the HALT mnemonic and stops subsequent execution.
    return true;
}

bool ShiftLInstruction::execute(ExecutionContext& context, RegisterValueOperand operand) const {
    const unsigned count = static_cast<unsigned>(operand.v2.as_unsigned() & 0x0F) + 1;
    const auto value = read_register(context.registers, operand.r1).as_unsigned();
    write_register(context.registers, operand.r1, Word((value << count) & WORD_MASK));
    return true;
}

bool ShiftRInstruction::execute(ExecutionContext& context, RegisterValueOperand operand) const {
    const unsigned count = static_cast<unsigned>(operand.v2.as_unsigned() & 0x0F) + 1;
    const auto value = read_register(context.registers, operand.r1).as_signed();
    write_register(context.registers, operand.r1, Word(value >> count));
    return true;
}

bool StaInstruction::execute(ExecutionContext& context, AddressOperand operand) const {
    store_register(context.memory, context.registers, operand.address, "A");
    return true;
}

bool StbInstruction::execute(ExecutionContext& context, AddressOperand operand) const {
    store_register(context.memory, context.registers, operand.address, "B");
    return true;
}

bool StchInstruction::execute(ExecutionContext& context, AddressOperand operand) const {
    const auto bytes = context.registers.read("A");
    store_byte(context.memory, operand.address, bytes.back());
    return true;
}

bool StlInstruction::execute(ExecutionContext& context, AddressOperand operand) const {
    store_register(context.memory, context.registers, operand.address, "L");
    return true;
}

bool StsInstruction::execute(ExecutionContext& context, AddressOperand operand) const {
    store_register(context.memory, context.registers, operand.address, "S");
    return true;
}

bool SttInstruction::execute(ExecutionContext& context, AddressOperand operand) const {
    store_register(context.memory, context.registers, operand.address, "T");
    return true;
}

bool StxInstruction::execute(ExecutionContext& context, AddressOperand operand) const {
    store_register(context.memory, context.registers, operand.address, "X");
    return true;
}

bool SubInstruction::execute(ExecutionContext& context, ValueOperand operand) const {
    const auto lhs = read_register(context.registers, "A").as_signed();
    write_register(context.registers, "A", Word(lhs - operand.value.as_signed()));
    return true;
}

bool SubRInstruction::execute(ExecutionContext& context, RegistersOperand operand) const {
    const auto lhs = read_register(context.registers, operand.r2).as_signed();
    const auto rhs = read_register(context.registers, operand.r1).as_signed();
    write_register(context.registers, operand.r2, Word(lhs - rhs));
    return true;
}

bool TixInstruction::execute(ExecutionContext& context, ValueOperand operand) const {
    const auto index = incremented(read_register(context.registers, "X"));
    write_register(context.registers, "X", index);
    compare(context.registers, index, operand.value);
    return true;
}

bool TixRInstruction::execute(ExecutionContext& context, RegisterOperand operand) const {
    const auto index = incremented(read_register(context.registers, "X"));
    write_register(context.registers, "X", index);
    compare(context.registers, index, read_register(context.registers, operand.r1));
    return true;
}


namespace {

std::uint8_t device_number(ValueOperand operand) {
    return static_cast<std::uint8_t>(operand.value.as_unsigned() & 0xFF);
}

[[noreturn]] void not_connected(std::uint8_t device) {
    static const char* HEX = "0123456789ABCDEF";
    throw std::runtime_error(std::string("device ") + HEX[device >> 4] + HEX[device & 0xF] +
                             " is not connected");
}

} // namespace

bool RdInstruction::execute(ExecutionContext& context, ValueOperand operand) const {
    const auto device = device_number(operand);
    if (device != INPUT_DEVICE) {
        const auto attached = context.devices ? context.devices->attached.find(device)
                                              : std::map<std::uint8_t, AttachedDevice>::iterator{};
        if (context.devices == nullptr || attached == context.devices->attached.end())
            not_connected(device);
        auto bytes = context.registers.read("A");
        // A latch reads its byte; a clock reads its signals since the last RD, and starts again from 0.
        // shortcut: Step Back over that RD does not give the count back, like a WD into a latch.
        bytes.back() = attached->second.value;
        if (attached->second.kind == AttachedDevice::Kind::Clock)
            attached->second.value = 0;
        context.registers.write("A", bytes);
        return true;
    }
    if (context.devices == nullptr || context.devices->input.empty())
        throw std::runtime_error("RD: no input available on device F1");

    // RD loads the rightmost byte of A and leaves the other two alone.
    auto bytes = context.registers.read("A");
    bytes.back() = context.devices->input.front();
    context.devices->consumed.push_back({context.devices->executed, bytes.back()});
    context.devices->input.pop_front();
    context.registers.write("A", bytes);
    // Channel F means "F1 has unread input": once the queue is empty there is nothing to signal.
    if (context.devices->input.empty()) {
        const auto pend = Word::from_bytes(context.registers.read("PEND")).as_unsigned();
        const auto cleared = pend & ~interrupts::pend_io(0xF);
        if (cleared != pend)
            context.registers.write("PEND", Word(cleared).to_bytes());
    }
    return true;
}

bool WdInstruction::execute(ExecutionContext& context, ValueOperand operand) const {
    const auto device = device_number(operand);
    if (device != OUTPUT_DEVICE) {
        if (context.devices == nullptr || context.devices->attached.count(device) == 0)
            not_connected(device);
        auto& attached = context.devices->attached.at(device);
        if (attached.kind == AttachedDevice::Kind::Latch)
            attached.value = context.registers.read("A").back();
        return true;
    }
    if (context.devices == nullptr)
        throw std::runtime_error("WD: no devices are connected");

    const auto a = context.registers.read("A");
    context.devices->events.execute(
        std::make_unique<architecture::events::DeviceWrite>(device, a.back()));
    return true;
}

bool TdInstruction::execute(ExecutionContext& context, ValueOperand operand) const {
    const auto device = device_number(operand);
    if (device != INPUT_DEVICE && device != OUTPUT_DEVICE &&
        (context.devices == nullptr || context.devices->attached.count(device) == 0))
        not_connected(device);
    set_condition_code(context.registers, CC_LESS);  // every device is always ready
    return true;
}

DEFINE_UNIMPLEMENTED_INSTRUCTION(AddFInstruction, FloatOperand)
DEFINE_UNIMPLEMENTED_INSTRUCTION(CompFInstruction, FloatOperand)
DEFINE_UNIMPLEMENTED_INSTRUCTION(DivFInstruction, FloatOperand)
DEFINE_UNIMPLEMENTED_INSTRUCTION(FixInstruction, NoneOperand)
DEFINE_UNIMPLEMENTED_INSTRUCTION(FloatInstruction, NoneOperand)
DEFINE_UNIMPLEMENTED_INSTRUCTION(HioInstruction, NoneOperand)
DEFINE_UNIMPLEMENTED_INSTRUCTION(LdfInstruction, FloatOperand)
DEFINE_UNIMPLEMENTED_INSTRUCTION(MulFInstruction, FloatOperand)
DEFINE_UNIMPLEMENTED_INSTRUCTION(NormInstruction, NoneOperand)
DEFINE_UNIMPLEMENTED_INSTRUCTION(SioInstruction, NoneOperand)
DEFINE_UNIMPLEMENTED_INSTRUCTION(SskInstruction, AddressOperand)
DEFINE_UNIMPLEMENTED_INSTRUCTION(StfInstruction, AddressOperand)
DEFINE_UNIMPLEMENTED_INSTRUCTION(SubFInstruction, FloatOperand)
DEFINE_UNIMPLEMENTED_INSTRUCTION(TioInstruction, NoneOperand)

#undef DEFINE_UNIMPLEMENTED_INSTRUCTION

// ---------------------------------------------------------------------------
// System instructions (Beck, Appendix A and 6.2.1). Privilege is checked before they run.

// LPS m loads SW, PC, A X L B S T (3 bytes each) and F (6) from the 30 bytes at m: how a handler
// returns (LPS on its work area's old-SW block) and how a program enables interrupts.
bool LpsInstruction::execute(ExecutionContext& context, AddressOperand operand) const {
    std::vector<byte_t> block;
    context.memory.read(operand.address.as_unsigned(), interrupts::CONTEXT_BYTES, block);
    static const char* const NAMES[] = {"SW", "PC", "A", "X", "L", "B", "S", "T"};
    std::size_t at = 0;
    for (const char* name : NAMES) {
        context.registers.write(name, std::vector<byte_t>(block.begin() + at, block.begin() + at + 3));
        at += 3;
    }
    context.registers.write("F", std::vector<byte_t>(block.begin() + at, block.begin() + at + 6));
    return true;
}

bool StswInstruction::execute(ExecutionContext& context, AddressOperand operand) const {
    context.memory.write(operand.address.as_unsigned(), context.registers.read("SW"));
    return true;
}

// SVC n raises a class I interrupt with ICODE n; it is taken right after this instruction when
// class I is unmasked, and stays pending (in PEND) otherwise.
bool SvcInstruction::execute(ExecutionContext& context, ValueOperand operand) const {
    const std::uint32_t pending = Word::from_bytes(context.registers.peek("PEND")).as_unsigned();
    const std::uint32_t next = (pending & ~(interrupts::PEND_SVC | interrupts::PEND_SVC_CODE)) |
                               interrupts::PEND_SVC | ((operand.value.as_unsigned() & 0xF) << 4);
    context.registers.write("PEND", Word(next).to_bytes());
    return true;
}

// STI m: the interval timer counts down from the 3 bytes at m, and its tick count starts again.
bool StiInstruction::execute(ExecutionContext& context, AddressOperand operand) const {
    std::vector<byte_t> value;
    context.memory.read(operand.address.as_unsigned(), 3, value);
    context.registers.write("TIMER", value);
    context.registers.write("TICKS", std::vector<byte_t>(3, 0));
    return true;
}
