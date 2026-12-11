import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PresetSelect } from "@/components/PresetSelect";
import { listPresets, savePreset, type Preset } from "@/lib/tools/presets";

const BUILTINS: Preset<string>[] = [{ name: "NES", data: "builtin-data", scope: "builtin" }];

function setup(props: Partial<Parameters<typeof PresetSelect<string>>[0]> = {}) {
    const onApply = vi.fn();
    const user = userEvent.setup();
    render(<PresetSelect kind="controller" projectId="p1" builtins={BUILTINS} value={null} modified={false} current="now" onApply={onApply} {...props} />);
    return { user, onApply, input: screen.getByRole("combobox", { name: "Preset" }) };
}

describe("PresetSelect", () => {
    afterEach(() => {
        vi.restoreAllMocks();
        localStorage.clear();
    });

    it("lists built-ins (locked), project and global presets, and applies the chosen one", async () => {
        savePreset("controller", "p1", "mine", "project-data", "project");
        savePreset("controller", "p1", "shared", "global-data", "global");
        const { user, onApply, input } = setup();

        await user.click(input);
        const options = screen.getAllByRole("option");
        expect(options.map((option) => option.textContent?.replace(/\s+/g, " ").trim())).toEqual(["NES", "mine", "shared"]);
        expect(within(options[0]).queryByRole("button")).toBeNull();
        expect(within(options[1]).getByRole("button", { name: "Share with every project" })).toBeTruthy();
        expect(within(options[2]).getByRole("button", { name: "Only for this project" })).toBeTruthy();

        await user.click(within(options[1]).getByText("mine"));
        expect(onApply).toHaveBeenCalledWith({ name: "mine", data: "project-data", scope: "project" });
        expect(screen.queryByRole("listbox")).toBeNull();
    });

    it("offers Save as only for a name nobody has, and saves the current config in the project scope", async () => {
        const { user, input } = setup();

        await user.type(input, "NES");
        expect(screen.queryByRole("option", { name: /Save as preset/ })).toBeNull();

        await user.clear(input);
        await user.type(input, "pad");
        await user.click(screen.getByRole("option", { name: "Save as preset “pad”" }));
        expect(listPresets("controller", "p1", []).map((preset) => [preset.scope, preset.name, preset.data])).toEqual([["project", "pad", "now"]]);
    });

    it("refuses a name that differs only in case, with a message", async () => {
        savePreset("controller", "p1", "Pad", "x", "project");
        const { user, input } = setup();

        await user.type(input, "pad");
        await user.click(screen.getByRole("option", { name: "Save as preset “pad”" }));
        expect(screen.getByRole("alert").textContent).toMatch(/already exists/i);
        expect(listPresets("controller", "p1", []).map((preset) => preset.name)).toEqual(["Pad"]);
    });

    it("moves a preset to the global scope with the globe, and back", async () => {
        savePreset("controller", "p1", "mine", "x", "project");
        const { user, input } = setup();

        await user.click(input);
        await user.click(screen.getByRole("button", { name: "Share with every project" }));
        expect(listPresets("controller", "p1", []).map((preset) => preset.scope)).toEqual(["global"]);
        await user.click(screen.getByRole("button", { name: "Only for this project" }));
        expect(listPresets("controller", "p1", []).map((preset) => preset.scope)).toEqual(["project"]);
    });

    it("deletes only after confirmation", async () => {
        savePreset("controller", "p1", "mine", "x", "project");
        const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
        const { user, input } = setup();

        await user.click(input);
        await user.click(screen.getByRole("button", { name: "Delete preset mine" }));
        expect(listPresets("controller", "p1", [])).toHaveLength(1);
        await user.click(screen.getByRole("button", { name: "Delete preset mine" }));
        expect(confirm).toHaveBeenCalledTimes(2);
        expect(listPresets("controller", "p1", [])).toEqual([]);
    });

    it("shows an asterisk after the name when the config was modified, and offers to save the changes", async () => {
        savePreset("controller", "p1", "mine", "old", "project");
        const { user, input } = setup({ value: "mine", modified: true, current: "edited" });
        expect((input as HTMLInputElement).value).toBe("mine *");

        await user.click(input);
        await user.click(screen.getByRole("option", { name: "Save changes to “mine”" }));
        expect(listPresets("controller", "p1", [])[0].data).toBe("edited");
    });

    it("moves with the arrow keys, applies with Enter, and Esc closes the list without reaching the page", async () => {
        const { user, onApply, input } = setup();
        const pageEsc = vi.fn();
        window.addEventListener("keydown", pageEsc);

        await user.click(input);
        await user.keyboard("{Escape}");
        expect(screen.queryByRole("listbox")).toBeNull();
        expect(pageEsc).not.toHaveBeenCalled();

        await user.keyboard("{ArrowDown}");
        expect(screen.getByRole("listbox")).toBeTruthy();
        await user.keyboard("{Enter}");
        expect(onApply).toHaveBeenCalledWith(BUILTINS[0]);

        await user.keyboard("{Escape}");
        expect(pageEsc).toHaveBeenCalled();
        window.removeEventListener("keydown", pageEsc);
    });
});
