import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import ProjectsPage from "@/app/page";
import { DEFAULT_INTERRUPTS_SOURCE } from "@/lib/simulator/defaultInterruptsSource";
import { DEFAULT_MACRO_SOURCE } from "@/lib/simulator/defaultMacroSource";
import { DEFAULT_MAIN_SOURCE } from "@/lib/simulator/defaultMainSource";
import { DEFAULT_LINKER_DADOS, DEFAULT_LINKER_MAXIMO, DEFAULT_LINKER_PROG } from "@/lib/simulator/defaultLinkerSources";
import type { Project } from "@/lib/simulator/Project";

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
        expect(store.saved[0].map((project) => project.name)).toEqual(["SIC/XE Syntax Tour", "Interrupts"]);
        const interrupts = store.saved[0][1];
        expect(interrupts.architecture).toBe(store.saved[0][0].architecture);
        expect(interrupts.files).toEqual({ "interrupts.asm": DEFAULT_INTERRUPTS_SOURCE });
        expect(interrupts.id).not.toBe(store.saved[0][0].id);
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
