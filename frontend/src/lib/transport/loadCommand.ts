// The simulator command that links `files` and loads them at `loadAddress`:
// `load [@<hex>] [relocate ]%<path> [%<path> ...]`. Address 0 is left out, which is the
// single-file `load %<path>` the simulator always accepted. `relocate` makes the linker
// relocate (the "ligador-relocador" variant) instead of the loader.
export function loadCommand(files: string[], loadAddress: number, relocateInLinker = false): string {
    const address = loadAddress === 0 ? "" : `@${loadAddress.toString(16).toUpperCase()} `;
    return `load ${address}${relocateInLinker ? "relocate " : ""}${files.map((file) => `%${file}`).join(" ")}`;
}
