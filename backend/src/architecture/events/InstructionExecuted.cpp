#include "architecture/events/InstructionExecuted.hpp"
#include "architecture/events/BatchSummary.hpp"

namespace architecture::events {

InstructionExecuted::InstructionExecuted(const InstructionDescription* instruction)
    : instruction(instruction) {}

bool InstructionExecuted::mutates() const noexcept { return false; }

bool InstructionExecuted::ends_instruction() const noexcept { return true; }

void InstructionExecuted::commit(EventState&) {}

void InstructionExecuted::restore(EventState&) {}

nlohmann::json InstructionExecuted::serialize() const {
    if (instruction == nullptr) {
        return {{"type", "InstructionExecuted"}, {"instruction", nullptr}};
    }

    return {
        {"type", "InstructionExecuted"},
        {"instruction", {
            {"id", instruction->id},
            {"mnemonic", instruction->mnemonic},
            {"opcode", instruction->opcode},
            {"formats", static_cast<std::uint8_t>(instruction->formats)},
            {"operand_type", static_cast<std::uint8_t>(instruction->operand_type)},
            {"flags", static_cast<std::uint8_t>(instruction->flags)}
        }}
    };
}

void InstructionExecuted::summarize(BatchSummary& summary) const {
    ++summary.executed;
}

} // namespace architecture::events
