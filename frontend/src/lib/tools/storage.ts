// The tools of each project, kept in this browser only (like the link settings).

import type { ToolInstance, ToolKind } from "@/lib/tools/registry";

const key = (projectId: string) => `sicxe.tools.${projectId}`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === "object" && !Array.isArray(value);

/** The stored tools; malformed data reads as none, a malformed entry is dropped. Unknown kinds stay. */
export function readTools(projectId: string): ToolInstance[] {
    try {
        const parsed: unknown = JSON.parse(localStorage.getItem(key(projectId)) ?? "[]");
        if (!Array.isArray(parsed)) return [];
        return parsed.flatMap((entry): ToolInstance[] =>
            isRecord(entry) && typeof entry.id === "string" && typeof entry.kind === "string" && isRecord(entry.config)
                ? [{ id: entry.id, kind: entry.kind, config: entry.config }]
                : [],
        );
    } catch {
        return [];
    }
}

export function writeTools(projectId: string, tools: ToolInstance[]): void {
    try {
        localStorage.setItem(key(projectId), JSON.stringify(tools));
    } catch {
        // Private windows and blocked storage: the tools last until the page closes.
    }
}

/** `tool-<kind>-<n>` with the smallest n not used yet. */
export function newToolId(kind: ToolKind, existing: ToolInstance[]): string {
    const used = new Set(existing.map((tool) => tool.id));
    for (let n = 1; ; n++) if (!used.has(`tool-${kind}-${n}`)) return `tool-${kind}-${n}`;
}
