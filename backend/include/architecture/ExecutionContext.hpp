#pragma once

class RegisterAccessor;
class MemoryAccessor;
struct Devices;

struct ExecutionContext
{
    RegisterAccessor& registers;
    MemoryAccessor& memory;
    Devices* devices = nullptr;
};
