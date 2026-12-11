#pragma once

#include <cstdint>


// INTERNAL: machine state the architecture keeps in registers (timer, pending interrupts): the client
// shows them apart from the register grid.
enum class RegisterType { GENERAL_PURPOSE = 0, SPECIAL_PURPOSE, INTERNAL };

struct RegisterDescription {
    RegisterDescription(uint32_t id,
                        const char* name,
                        const char* description,
                        uint32_t width,
                        RegisterType type = RegisterType::SPECIAL_PURPOSE)
        : id(id)
        , name(name)
        , description(description)
        , width(width)
        , type(type) {}

    uint8_t id;

    const char* name;

    const char* description;

    uint32_t width;

    RegisterType type;
};
