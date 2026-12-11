# Bottom Panel Tabs and Full Screen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, inline (no subagents). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the bottom panel into tabs (Terminal, Screen); double-clicking a tab maximises it below the top bar; Esc restores; a toast explains Esc.

**Architecture:** A `BottomPanel` component wraps the existing `Tabs` (which gains an optional double-click callback) with the `Console` in the Terminal tab and a placeholder in the Screen tab. `EditorPage` keeps `maximized: boolean`. While maximised, the bottom panel's content wrapper is lifted out visually with `position: fixed` over the area below the top bar (nothing moves in the React tree, so xterm and every other view stay mounted); the explorer, the editors, the right panel and the status bar get `inert` and are covered. A capture-phase Esc listener restores. A small `Toast` shows the Esc hint.

**Tech Stack:** Next.js / React 19 / TypeScript, Tailwind (zinc dark theme), `react-resizable-panels` 4 (layout stays as is), xterm with `FitAddon` (already refits on resize), Vitest + Testing Library + user-event.

**Spec:** [2026-12-11-bottom-panel-tabs-design.md](../specs/2026-12-11-bottom-panel-tabs-design.md)

## Global Constraints

- Tabs: ids `terminal` and `screen`; labels pt "Terminal" / en "Terminal", pt "Tela" / en "Screen". Default selected: `terminal`.
- Double-click on a tab selects it and maximises the bottom panel; double-click again (on any tab) while maximised restores.
- Esc restores from anywhere, including while xterm has focus: `window.addEventListener("keydown", handler, { capture: true })`, active only while maximised; it calls `preventDefault()` and `stopPropagation()` so xterm does not also receive it. When not maximised, Esc behaves as today.
- Toast on entering maximised mode: pt "Pressione Esc para sair da tela cheia" / en "Press Esc to exit full screen"; `role="status"`, `aria-live="polite"`; visible 3000 ms, then gone; does not take focus. Re-entering shows it again.
- Screen placeholder: pt "Nenhum dispositivo de vídeo. Adicione uma ferramenta PPU." / en "No video device. Add a PPU tool."
- Nothing unmounts when maximising or restoring (the terminal buffer, editor content and scroll survive).
- Styling follows the zinc theme of `Tabs`/`TopBar`; no new dependencies; every string in both languages in `frontend/src/lib/i18n.tsx`.
- Commit messages `[Feat]: …`, `[Test]: …`, **no Co-Authored-By or any Claude attribution line**.
- Executed on `feat/toolchain` (agent B, `C:\Dev\SIC-XE-wt-toolchain`, ports 8082 / 3002 / `API_TEST_PORTS=18450-18459`), which does not have T1+T2 yet. T1+T2 also edits `EditorPage.tsx` (Continue/Pause, terminal input) on the other branch: keep your `EditorPage.tsx` edits small and local (the bottom `Panel`, one state, one effect, the `inert` attributes) and do **not** touch `Console.tsx`; the conflicts are resolved at merge time by the orchestrator.

## Baseline

Take the counts at the start (frontend `npm test`, `npm run lint`). Lint has a pre-existing `set-state-in-effect` error in `EditorPage.tsx` and 2 warnings; add none. `EditorPage.linker.test.tsx`'s rename test is flaky under load.

## Review Focus

1. **Esc while the terminal has focus** restores the layout and does not reach xterm. Test in Task 2 (dispatch Esc with focus inside the terminal container).
2. **Terminal content survives** maximise → restore (it is not remounted). Test in Task 2 (the mocked Console is mounted exactly once).
3. **Esc when not maximised** still closes the command palette and nothing else. Test in Task 2.
4. **Keyboard focus cannot reach hidden panels** while maximised (`inert`). Test in Task 2.
5. **Double-click on the already-selected tab** maximises (and a second double-click restores). Test in Task 1/2.

---

### Task 1: `Tabs` double-click and the `BottomPanel` component

**Files:**
- Modify: `frontend/src/components/Tabs.tsx` (`TabsProps.onTabDoubleClick?: (id: string) => void`, wired on each tab button)
- Create: `frontend/src/components/BottomPanel.tsx`, `frontend/src/components/BottomPanel.test.tsx`
- Modify: `frontend/src/lib/i18n.tsx` (`bottom.label`, `bottom.terminal`, `bottom.screen`, `bottom.noScreen`)
- Test: the existing Tabs test file if there is one (else add the case to `BottomPanel.test.tsx`)

**Interfaces:**
- Produces: `BottomPanel({ terminal, screen, maximized, onToggleMaximized }: { terminal: ReactNode; screen?: ReactNode; maximized: boolean; onToggleMaximized: () => void })`. When `screen` is omitted, the Screen tab shows the placeholder. It renders `Tabs` with `label={t("bottom.label")}` and `onTabDoubleClick={(id) => { select id; onToggleMaximized(); }}`. It exposes `data-maximized={maximized}` on its root for styling and tests.

- [ ] **Step 1: Failing tests** (`BottomPanel.test.tsx`, render inside the app's i18n provider the way other component tests do):
  - renders tabs "Terminal" and "Screen" (en), Terminal selected, the `terminal` node visible;
  - clicking "Screen" shows "No video device. Add a PPU tool.";
  - double-clicking "Screen" calls `onToggleMaximized` once and selects Screen;
  - double-clicking the already-selected tab calls it too.
  Run: `cd frontend && npx vitest run src/components/BottomPanel.test.tsx` → FAIL (module missing).
- [ ] **Step 2: Implement** `onTabDoubleClick` in `Tabs` and `BottomPanel` (+ i18n keys).
- [ ] **Step 3: Pass** the same command; then `npx vitest run src/components` → all PASS.
- [ ] **Step 4: Commit** `git add frontend/src && git commit -m "[Feat]: Add the Terminal and Screen tabs for the bottom panel"`

---

### Task 2: Maximise in `EditorPage`, Esc, and the toast

**Files:**
- Create: `frontend/src/components/Toast.tsx` (a tiny presentational component: `Toast({ message }: { message: string | null })`, fixed, centred near the top under the top bar, zinc-800 background, small text, fades; renders nothing for `null`)
- Modify: `frontend/src/components/EditorPage.tsx` (replace the bare `<Console … />` in the bottom `Panel` with `<BottomPanel terminal={<Console … />} maximized={maximized} onToggleMaximized={…} />`; state; Esc listener; toast timer; `inert` + covering), `frontend/src/lib/i18n.tsx` (`bottom.escHint`)
- Test: new `frontend/src/components/EditorPage.fullscreen.test.tsx`, built like the other EditorPage test files (same mocks for Monaco, the simulator and `Console`; give the `Console` mock a `data-testid="console"` and a mount counter)

**Interfaces:**
- Consumes: Task 1's `BottomPanel`.
- Produces: nothing for other tasks.

- [ ] **Step 1: Failing tests** in `EditorPage.fullscreen.test.tsx` (use `vi.useFakeTimers({ shouldAdvanceTime: true })` for the toast):
  - double-click the "Terminal" tab → the toast "Press Esc to exit full screen" is shown; the file explorer region and the right panel are `inert`; after advancing 3000 ms the toast is gone;
  - focus an element inside the console mock, press Esc → layout restored (no `inert` left) and the console mock was mounted exactly **once** over the whole test;
  - not maximised: open the palette (Ctrl+Shift+P), press Esc → the palette closes and nothing else changes;
  - double-click again while maximised → restored.
  Run: `cd frontend && npx vitest run src/components/EditorPage.fullscreen.test.tsx` → FAIL.
- [ ] **Step 2: Implement.**
  - `const [maximized, setMaximized] = useState(false)`; `toggleMaximized` sets it and, when entering, sets the toast message and a 3000 ms timeout clearing it (clear the timeout on exit/unmount).
  - Covering: wrap the bottom panel's content in a `div` whose class is normal (`h-full`) when not maximised, and when maximised `fixed inset-x-0 bottom-0 z-40 bg-zinc-950` with `top` equal to the top bar's height (measure the `TopBar` wrapper with a ref + `ResizeObserver`, or give the top bar a fixed height class and reuse that value; pick one and say which). Nothing is re-parented.
  - `inert` on the explorer panel content, the editor area, the right panel content and the `StatusBar` wrapper while maximised; the status bar is also visually covered/hidden.
  - Esc: a `useEffect` that, only while `maximized`, adds a **capture-phase** `keydown` listener on `window` for `Escape` → `preventDefault`, `stopPropagation`, `setMaximized(false)`; removed on cleanup. The existing bubbling Esc handler (palette) is untouched.
  - After toggling, xterm refits through its existing resize handling; if the fit does not happen in the browser check (Step 4), trigger a `window` `resize` event after the state change.
- [ ] **Step 3: Pass** the test file, then `npm test` and `npm run lint` → all PASS, lint only the baseline.
- [ ] **Step 4: Manual check** in the browser on your own ports: double-click Terminal → terminal fills everything below the top bar, toast shows and fades; type a command, Esc → back, the terminal still shows the earlier output; same for Screen; Run/Step/Continue in the top bar keep working while maximised. Stop the servers.
- [ ] **Step 5: Commit** `git add frontend/src && git commit -m "[Feat]: Maximise the bottom panel with a double-click and restore it with Esc"`

---

## Report back (fixed format)

1. Tasks done, with commit hashes.
2. Test results vs baseline: frontend tests, lint (and CTest/API only if you touched the backend; this plan should not).
3. Deviations from the plan, each with the reason (including how the top offset was measured).
4. Open problems or doubts (anything in the Review Focus you could not verify).
5. `git diff --stat <commit before Task 1>..HEAD`.
