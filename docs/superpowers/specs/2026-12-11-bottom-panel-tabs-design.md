# Bottom panel tabs (Terminal + Screen) with full screen — design

Approved by the user on 2026-12-11.

## Intent
The bottom panel (today only the xterm terminal) becomes a tabbed panel: **Terminal** and **Screen**. Screen is where the console's video output will appear (the PPU tool, later). Either tab can take over the whole work area for a demo or for playing the game, and come back with Esc.

## Goals
- Tabs **Terminal** and **Screen** in the bottom panel, using the existing accessible `Tabs` component.
- **Double-click on a tab** maximises that tab: only the top bar (run controls) stays visible; the explorer, the editors and the right panel are hidden and the tab fills everything below the top bar.
- **Esc** leaves maximised mode, from anywhere (also while xterm has focus): a capture-phase `keydown` listener runs before xterm and the palette.
- On entering maximised mode, a **toast** for about 3 s: pt "Pressione Esc para sair da tela cheia" / en "Press Esc to exit full screen". It does not steal focus.
- Hidden panels stay **mounted** (`hidden`, not unmounted), so editor state, scroll, the terminal buffer and the macro/linker views survive. xterm refits through its existing `FitAddon` on resize.
- Until a video device exists, the Screen tab shows a placeholder: pt "Nenhum dispositivo de vídeo. Adicione uma ferramenta PPU." / en "No video device. Add a PPU tool."
- Every string in both languages in `i18n.tsx`.

## Non-goals
- The browser's Fullscreen API (it would hide the top bar and show the browser's own Esc message).
- Anything the Screen tab draws (that is the PPU tool's job).
- Remembering maximised mode across reloads.

## Constraints
- **Esc is reserved** for leaving full screen: the future controller tool must not offer Esc as a mappable key. When not maximised, Esc keeps its current meaning (closing the palette).
- Touches `EditorPage.tsx` and `Console.tsx`, which T1+T2 is changing: implement **after T1+T2 is merged** into `final-video`.

## Approaches
1. **In-app maximise (chosen):** hide the sibling panels inside the existing `react-resizable-panels` layout and let the bottom panel fill the area. Matches the request exactly (top bar stays) and keeps every view mounted.
2. Browser Fullscreen API on the panel element: rejected, it hides the top bar and replaces our toast with the browser's.
3. A separate route/page for the screen: rejected, it would unmount the editor state and split the run controls from the program.

## Left to the builder
- How the layout hides the panels (conditional `hidden` class, or collapsing panels through the library's API), as long as nothing unmounts.
- The toast's look, following the zinc dark theme (small, top-centre or bottom-centre, fades out).
- Whether the tab bar shows a small "maximise" hint icon (optional).
