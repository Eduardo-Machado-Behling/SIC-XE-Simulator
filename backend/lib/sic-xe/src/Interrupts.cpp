#include "Interrupts.hpp"

namespace interrupts {

// Priority: class I, II, III, IV (Beck). Among I/O channels the lowest number goes first (our call).
// Class II is never left pending: a program fault is taken at once or stops the run.
std::optional<Pending> next_pending(std::uint32_t sw, std::uint32_t pend) {
    const bool idle = (sw & SW_IDLE) != 0;
    if (!idle && (pend & PEND_SVC) && (sw & mask_bit(Class::Svc)))
        return Pending{Class::Svc, static_cast<std::uint8_t>((pend & PEND_SVC_CODE) >> 4), PEND_SVC | PEND_SVC_CODE};
    if (!idle && (pend & PEND_TIMER) && (sw & mask_bit(Class::Timer)))
        return Pending{Class::Timer, 0, PEND_TIMER};
    if (sw & mask_bit(Class::Io)) {
        for (unsigned channel = 0; channel < 16; ++channel)
            if (pend & pend_io(channel))
                return Pending{Class::Io, static_cast<std::uint8_t>(channel), pend_io(channel)};
    }
    return std::nullopt;
}

} // namespace interrupts
