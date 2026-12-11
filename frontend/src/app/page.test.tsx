import { DEFAULT_CONTROLLER_SOURCE, DEFAULT_TIMER_SOURCE } from "@/lib/simulator/defaultDeviceDemos";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import ProjectsPage from "@/app/page";
import { DEFAULT_INTERRUPTS_SOURCE } from "@/lib/simulator/defaultInterruptsSource";
import { DEFAULT_MACRO_SOURCE } from "@/lib/simulator/defaultMacroSource";
import { DEFAULT_MAIN_SOURCE } from "@/lib/simulator/defaultMainSource";
import { DEFAULT_LINKER_DADOS, DEFAULT_LINKER_MAXIMO, DEFAULT_LINKER_PROG } from "@/lib/simulator/defaultLinkerSources";
import { faulltyProjectFiles } from "@/lib/simulator/defaultProjectFiles";
import { readLinkSettings } from "@/lib/simulator/linkSettings";
import type { Project } from "@/lib/simulator/Project";
import { readTools } from "@/lib/tools/storage";

// The projects page with its backends faked: the simulator answers one
// architecture, and the project store keeps what the page saves.
const store = vi.hoisted(() => ({
    stored: [] as Project[],
    saved: [] as Project[][],
}));

// One object for every render: the page's effect depends on it.
const simulator = vi.hoisted(() => ({ architectures: async () => ["SIC/XE"] }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));

vi.mock("@/lib/simulator/Simulator", () => ({
    Simulator: { get: () => simulator },
}));

vi.mock("@/lib/simulator/ProjectSessionSync", () => ({
    readStoredProjects: () => store.stored,
    saveStoredProjects: (projects: Project[]) => { store.saved.push(projects); },
    syncProjectsToSession: async () => {},
}));

// The syntax tour, the macro tour and the linker tour (three files, switched off for linking).
const DEFAULT_FILES = {
    "main.asm": DEFAULT_MAIN_SOURCE,
    "macro.asm": DEFAULT_MACRO_SOURCE,
    "linker/prog.asm": DEFAULT_LINKER_PROG,
    "linker/maximo.asm": DEFAULT_LINKER_MAXIMO,
    "linker/dados.asm": DEFAULT_LINKER_DADOS,
};

describe("ProjectsPage default files", () => {
    afterEach(() => {
        store.stored = [];
        store.saved = [];
    });

    it("gives the first-visit project the syntax tour and the macro tour", async () => {
        render(<ProjectsPage />);

        await waitFor(() => expect(store.saved).toHaveLength(1));
        const [tour] = store.saved[0];
        expect(tour.name).toBe("SIC/XE Syntax Tour");
        expect(tour.files).toEqual(DEFAULT_FILES);
    });

    it("makes the Interrupts project next to it on the first visit", async () => {
        render(<ProjectsPage />);

        await waitFor(() => expect(store.saved).toHaveLength(1));
        expect(store.saved[0].map((project) => project.name)).toEqual(["SIC/XE Syntax Tour", "Interrupts", "FAuLLty"]);
        const interrupts = store.saved[0][1];
        expect(interrupts.architecture).toBe(store.saved[0][0].architecture);
        expect(interrupts.files).toEqual({
            "interrupts.asm": DEFAULT_INTERRUPTS_SOURCE,
            "controller.asm": DEFAULT_CONTROLLER_SOURCE,
            "timer.asm": DEFAULT_TIMER_SOURCE,
        });
        expect(interrupts.id).not.toBe(store.saved[0][0].id);
        expect(readTools(interrupts.id).map((tool) => tool.kind)).toEqual(["controller", "clock"]);
    });

    it("makes the FAuLLty game on the first visit, with its tools and its link set", async () => {
        render(<ProjectsPage />);

        await waitFor(() => expect(store.saved).toHaveLength(1));
        const game = store.saved[0][2];
        expect(game.name).toBe("FAuLLty");
        expect(game.files).toEqual(faulltyProjectFiles());
        expect(Object.keys(game.files).sort()).toEqual([
            "faullty/board.asm", "faullty/gfx.asm", "faullty/input.asm", "faullty/main.asm",
            "faullty/pieces.asm", "faullty/render.asm", "faullty/rng.asm",
        ]);

        const tools = readTools(game.id);
        expect(tools.map((tool) => tool.kind)).toEqual(["controller", "clock", "ppu"]);
        expect(tools[0].config).toMatchObject({ device: 0x10 });
        expect(tools[1].config).toEqual({ device: 0x20, hz: 60, enabled: true });
        expect(tools[2].config).toMatchObject({ presetName: "NES" });

        const link = readLinkSettings(game.id);
        expect(link.linkSet.sort()).toEqual(Object.keys(game.files).sort());
        expect(link.loadAddress).toBe(0);
    });

    it("does not add it for a returning visitor", async () => {
        store.stored = [{ id: "kept", name: "Kept", architecture: "SIC/XE", files: { "a.asm": "" } }];
        render(<ProjectsPage />);
        await screen.findByText("Kept");
        expect(store.saved).toHaveLength(0);
    });

    it("gives a new project the same files", async () => {
        store.stored = [{ id: "kept", name: "Kept", architecture: "SIC/XE", files: { "a.asm": "" } }];
        const user = userEvent.setup();
        render(<ProjectsPage />);

        await user.click(await screen.findByRole("button", { name: "New project" }));
        await user.type(screen.getByLabelText("Project name"), "Fresh");
        await user.click(screen.getByRole("button", { name: "Create project" }));

        await waitFor(() => expect(store.saved).toHaveLength(1));
        const created = store.saved[0].find((project) => project.name === "Fresh");
        expect(created?.files).toEqual(DEFAULT_FILES);
        expect(store.saved[0].find((project) => project.id === "kept")?.files).toEqual({ "a.asm": "" });
    });
});
