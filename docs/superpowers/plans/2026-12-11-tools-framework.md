# Tools Framework Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, inline (no subagents). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The right panel gets scrollable tabs, a "+" button, removable tool tabs, an "Add Tool" finder, a Ctrl+O tab finder, per-project tool persistence and a reusable preset dropdown. Tools themselves (Controller, Clock, PPU) come in the next plans; this plan ships the framework with a registry they plug into.

**Architecture:** A small tool registry (`lib/tools/registry.ts`) maps a tool kind to its label, defaults and tab component. `EditorPage` owns `tools: ToolInstance[]`, persisted per project (`lib/tools/storage.ts`, same pattern as `linkSettings.ts`). `ExecutionView` appends one tab per tool after the four essentials. `Tabs` gains a scrollable strip, per-tab close buttons and a trailing slot. `CommandPalette` gains multiple groups so a finder can show a tree. Presets live in `lib/tools/presets.ts` and the `PresetSelect` component.

**Tech Stack:** Next.js / React 19 / TypeScript, Tailwind (zinc theme), cmdk (already installed), lucide-react, Vitest + Testing Library + user-event.

**Spec:** [2026-12-11-tools-design.md](../specs/2026-12-11-tools-design.md), section 1.

## Global Constraints

- Essentials, in order: CPU, Assembler, Macros, Linker; never removable; their ids stay `cpu`, `assembler`, `macros`, `linker`.
- Tool tab id = the instance id (`tool-<kind>-<n>`), label from the registry plus `(<device hex>)` when the config has a `device` field.
- Add Tool finder: group "Devices"/"Dispositivos" with the registry's kinds. In this plan the registry has one test-only kind (`demo`) **behind a flag used only by tests**, so production shows an empty group with the text pt "Nenhuma ferramenta disponível ainda" / en "No tools available yet" until the next plans register Controller, Clock and PPU. (Our call: no fake tool in the product.)
- Ctrl+O and the palette command "Go to tab"/"Ir para aba" open the tab finder (all tabs); picking one selects it. `preventDefault` on Ctrl+O (and Cmd+O).
- Palette command "Add Tool"/"Adicionar ferramenta" opens the Add Tool finder.
- Persistence: `localStorage` `sicxe.tools.<projectId>` = `[{ id, kind, config }]`; malformed → `[]`; unknown kinds are kept in storage but not shown (forward compatible, our call).
- Presets: `localStorage` `sicxe.presets.<kind>.<projectId>` and `sicxe.presets.<kind>.global`, each `[{ name, data }]`; names unique per scope, case-insensitive; built-ins come from code and are locked.
- `PresetSelect` UX exactly as the spec: globe toggle and delete icon on the right of each non-built-in option; typing an unknown name offers "Save as preset “<name>”"/"Salvar como predefinição “<nome>”"; delete asks for confirmation; a modified config shows an asterisk after the preset name.
- Every string in both languages; no new dependencies; keyboard accessible (tabs keep their WAI-ARIA behaviour; close buttons reachable and labelled pt "Remover <ferramenta>" / en "Remove <tool>").
- Commit messages `[Feat]/[Test]`, **no Co-Authored-By or any Claude attribution line**. Agent B, `C:\Dev\SIC-XE-wt-toolchain`, ports 8082 / 3002 / `API_TEST_PORTS=18450-18459`.

## Baseline

Your merge commit `8285cf2`: CTest 158, API 159, vitest 361, lint = one `set-state-in-effect` error + 2 warnings. This plan is frontend-only: run vitest, tsc and lint.

## Review Focus

1. **Many tabs:** with 10 tools the strip scrolls, the selected tab is scrolled into view, "+" stays visible. Test in Task 1.
2. **Removing the selected tool tab** selects its left neighbour (or CPU), never an empty panel. Test in Task 2.
3. **Reload:** tools and their configs come back exactly; corrupt storage yields no tools and no crash. Test in Task 2.
4. **Preset name clash and case:** saving "nes" when "NES" exists in the same scope is refused with a message; the same name in project and global scope is allowed and shown with the globe. Test in Task 3.
5. **Ctrl+O while typing in the editor or terminal** still opens the finder and does not insert anything. Test in Task 2.

---

### Task 1: `Tabs` strip: scroll, close buttons, trailing slot; `CommandPalette` groups

**Files:** `frontend/src/components/Tabs.tsx` (+ test), `frontend/src/components/CommandPalette.tsx` (+ test), i18n.

**Interfaces:**
- `TabDefinition` gains `onClose?: () => void` (renders a ✕ button after the label; Delete key on a focused closable tab also closes).
- `TabsProps` gains `trailing?: ReactNode` (rendered after the scroll area, always visible).
- The tab list is a horizontally scrollable container (`overflow-x-auto`, thin scrollbar, wheel scrolls horizontally); selecting a tab calls `scrollIntoView({ inline: "nearest", block: "nearest" })` on it.
- `CommandPaletteProps` gains `groups?: { heading: string; actions: CommandPaletteAction[] }[]`; when given, it is rendered instead of `heading`/`actions` (which keep working).

- [ ] Failing tests: closable tab shows ✕ with the label "Remove <label>", clicking it calls `onClose` and does not select the tab; Delete on a focused closable tab calls it; `trailing` is rendered outside the tablist; selecting a tab calls `scrollIntoView` (stub it in jsdom); `CommandPalette` with two groups renders both headings and filters across them.
- [ ] Implement; pass; `npx vitest run src/components`.
- [ ] Commit `[Feat]: Let tabs scroll, close and carry trailing controls`.

### Task 2: Tool registry, instances, persistence, Add Tool and Ctrl+O

**Files:** create `frontend/src/lib/tools/registry.ts`, `frontend/src/lib/tools/storage.ts` (+ tests); modify `ExecutionView.tsx`, `EditorPage.tsx`, i18n; new `frontend/src/components/EditorPage.tools.test.tsx` (same mocks as the other EditorPage test files).

**Interfaces:**
- `type ToolKind = string` (registered kinds); `type ToolInstance = { id: string; kind: ToolKind; config: Record<string, unknown> }`.
- `type ToolDefinition = { kind; label: (t) => string; icon: LucideIcon; defaultConfig: () => Record<string, unknown>; single?: boolean; Tab: ComponentType<{ tool: ToolInstance; onChange: (config) => void; context: ToolContext }> }`; `ToolContext` = what tool tabs need from the page (simulator, memory, registers, running, …; start minimal: `{ simulator, projectId }`, later plans extend it).
- `registerTool(def)`, `toolDefinitions()`, `toolDefinition(kind)`; test-only `__registerTestTool` (not exported from an index used by the app).
- `readTools(projectId): ToolInstance[]`, `writeTools(projectId, tools)`; `newToolId(kind, existing)`.
- `ExecutionView` props: `tools`, `onRemoveTool(id)`, `onAddToolClick()`, `toolContext`, `selectedTab`/`onSelectTab` lifted to `EditorPage` (so Ctrl+O can select).

- [ ] Failing tests: storage round trip and malformed data; with a test tool registered, the "+" opens the finder, picking adds a tab (selected) and persists; a `single` kind cannot be added twice (its item is disabled with a hint); ✕ removes and selects the left neighbour; reload restores; Ctrl+O (also with focus inside a textarea standing in for the editor) opens the tab finder and picking "Linker" selects it; the palette has "Add Tool" and "Go to tab".
- [ ] Implement; pass; vitest, tsc, lint.
- [ ] Commit `[Feat]: Add tools to the right panel and find tabs with Ctrl+O`.

### Task 3: Presets and `PresetSelect`

**Files:** create `frontend/src/lib/tools/presets.ts` (+ test), `frontend/src/components/PresetSelect.tsx` (+ test), i18n.

**Interfaces:**
- `type Preset<T> = { name: string; data: T; scope: "builtin" | "project" | "global" }`.
- `listPresets<T>(kind, projectId, builtins: Preset<T>[]): Preset<T>[]` (built-ins first, then project, then global, each alphabetical), `savePreset(kind, projectId, name, data, scope)` (throws `PresetNameTaken`), `deletePreset(kind, projectId, name, scope)`, `setPresetScope(kind, projectId, name, from, to)` (the globe toggle moves it between storages; refuses on a clash).
- `PresetSelect<T>({ kind, projectId, builtins, value: string | null, modified: boolean, current: T, onApply: (preset) => void })`: a combobox (input + listbox; keyboard: arrows, Enter, Esc closes the list without leaving full screen — call `stopPropagation` only when the list is open).

- [ ] Failing tests per Global Constraints and Review Focus 4: list order; apply; save-as appears only for unknown names; globe moves scope (and back); delete with confirm (stub `window.confirm`); clash messages; asterisk when `modified`.
- [ ] Implement; pass; vitest, tsc, lint.
- [ ] Commit `[Feat]: Add project and global presets with a reusable selector`.

## Report back (fixed format)
1. Tasks and commits. 2. vitest/tsc/lint vs baseline. 3. Deviations with reasons. 4. Open problems (Review Focus not verified; a headless-Edge smoke of "+", Ctrl+O and ✕ if you can). 5. `git diff --stat 8285cf2..HEAD`.
