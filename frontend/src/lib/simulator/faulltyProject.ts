// What the "FAuLLty" project starts with besides its files: the tools it plays with (a Controller on
// device 10, a 60 Hz Clock on device 20 and a PPU with the NES layout) and the link set that builds the
// game (every module, loaded at address 0 because the interrupt work areas are at fixed addresses).

import { NES_HARDWARE } from "@/lib/ppu/hardware";
import { faulltyProjectFiles } from "@/lib/simulator/defaultProjectFiles";
import { writeLinkSettings } from "@/lib/simulator/linkSettings";
import { defaultClockConfig } from "@/lib/tools/clock";
import { defaultControllerConfig } from "@/lib/tools/controller";
import { writeTools } from "@/lib/tools/storage";

export const FAULLTY_PROJECT_NAME = "FAuLLty";

export function seedFaulltyProject(projectId: string): void {
    writeTools(projectId, [
        { id: "tool-controller-1", kind: "controller", config: { ...defaultControllerConfig() } },
        { id: "tool-clock-1", kind: "clock", config: { ...defaultClockConfig() } },
        { id: "tool-ppu-1", kind: "ppu", config: { hardware: NES_HARDWARE, presetName: "NES" } },
    ]);
    writeLinkSettings(projectId, { linkSet: Object.keys(faulltyProjectFiles()), loadAddress: 0, relocateInLinker: false });
}
