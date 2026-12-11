"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { useT } from "@/lib/i18n";

// ============================================================
// Types
// ============================================================

export type TabDefinition = {
    id: string;
    label: string;
    content: ReactNode;
    /** Makes the tab closable: a button after its label, and the Delete key on the focused tab. */
    onClose?: () => void;
};

export type TabsProps = {
    tabs: TabDefinition[];
    label: string;
    defaultTabId?: string;
    // Set selectedId to control the selection from the parent; onSelect is
    // called whenever the user picks a tab, controlled or not.
    selectedId?: string;
    onSelect?: (id: string) => void;
    // Called after a double-click on a tab, which also selects it.
    onTabDoubleClick?: (id: string) => void;
    /** Always visible after the scrolling tab strip, e.g. an "add" button. */
    trailing?: ReactNode;
};

// ============================================================
// Tabs
// ============================================================

// Accessible tabs (WAI-ARIA tabs pattern). Every panel stays mounted and the
// inactive ones are hidden, so a view keeps its state, such as its scroll
// position, while another tab is shown.
export function Tabs({ tabs, label, defaultTabId, selectedId: controlledId, onSelect, onTabDoubleClick, trailing }: TabsProps) {
    const t = useT();
    const baseId = useId();
    const [uncontrolledId, setUncontrolledId] = useState(defaultTabId);
    const tabRefs = useRef(new Map<string, HTMLButtonElement>());

    // An id that names no tab falls back to the first one, so a tab is always
    // selected and reachable with the keyboard.
    const requestedId = controlledId ?? uncontrolledId;
    const selectedId = tabs.some((tab) => tab.id === requestedId) ? requestedId : tabs[0]?.id;

    // A strip with many tabs scrolls: keep the selected one in view.
    useEffect(() => {
        if (selectedId) tabRefs.current.get(selectedId)?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
    }, [selectedId]);

    const tabId = (id: string) => `${baseId}-tab-${id}`;
    const panelId = (id: string) => `${baseId}-panel-${id}`;

    const select = (id: string, focus: boolean) => {
        setUncontrolledId(id);
        onSelect?.(id);
        if (focus) tabRefs.current.get(id)?.focus();
    };

    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        // Chords such as Alt+ArrowLeft (Back) belong to the browser.
        if (event.altKey || event.ctrlKey || event.metaKey) return;

        const current = tabs.findIndex((tab) => tab.id === selectedId);
        let next: number;

        switch (event.key) {
            case "Delete": {
                const focused = tabs.find((tab) => tabRefs.current.get(tab.id) === event.target);
                if (focused?.onClose) {
                    event.preventDefault();
                    focused.onClose();
                }
                return;
            }
            case "ArrowRight":
                next = (current + 1) % tabs.length;
                break;
            case "ArrowLeft":
                next = (current - 1 + tabs.length) % tabs.length;
                break;
            case "Home":
                next = 0;
                break;
            case "End":
                next = tabs.length - 1;
                break;
            default:
                return;
        }

        event.preventDefault();
        select(tabs[next].id, true);
    };

    return (
        <div className="flex h-full min-h-0 w-full flex-col">
            <div className="flex h-9 shrink-0 items-end border-b border-zinc-800 bg-zinc-900">
                <div
                    role="tablist"
                    aria-label={label}
                    onKeyDown={onKeyDown}
                    // The wheel scrolls the strip sideways when tabs overflow.
                    onWheel={(event) => {
                        if (event.deltaX === 0) event.currentTarget.scrollLeft += event.deltaY;
                    }}
                    className="
                        flex
                        h-full
                        min-w-0
                        flex-1
                        items-end
                        gap-1
                        overflow-x-auto
                        overflow-y-hidden
                        px-2
                        [scrollbar-width:none]
                    "
                >
                    {tabs.map((tab) => {
                        const selected = tab.id === selectedId;

                        return (
                            <div key={tab.id} role="presentation" className="flex shrink-0 items-end">
                                <button
                                    ref={(element) => {
                                        if (element) tabRefs.current.set(tab.id, element);
                                        else tabRefs.current.delete(tab.id);
                                    }}
                                    type="button"
                                    role="tab"
                                    id={tabId(tab.id)}
                                    aria-selected={selected}
                                    aria-controls={panelId(tab.id)}
                                    tabIndex={selected ? 0 : -1}
                                    onClick={() => select(tab.id, false)}
                                    onDoubleClick={onTabDoubleClick ? () => onTabDoubleClick(tab.id) : undefined}
                                    className={`
                                        -mb-px
                                        whitespace-nowrap
                                        border-b-2
                                        px-3
                                        py-1.5
                                        text-xs
                                        font-semibold
                                        uppercase
                                        tracking-wide
                                        transition-colors
                                        focus-visible:outline
                                        focus-visible:outline-blue-500
                                        ${selected
                                            ? "border-blue-500 text-zinc-100"
                                            : "border-transparent text-zinc-400 hover:text-zinc-200"}
                                    `}
                                >
                                    {tab.label}
                                </button>
                                {tab.onClose && (
                                    <button
                                        type="button"
                                        aria-label={t("tabs.remove", { tab: tab.label })}
                                        title={t("tabs.remove", { tab: tab.label })}
                                        onClick={tab.onClose}
                                        className="mb-1 rounded p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-100 focus-visible:outline focus-visible:outline-blue-500"
                                    >
                                        <X size={12} aria-hidden="true" />
                                    </button>
                                )}
                            </div>
                        );
                    })}
                </div>
                {trailing && <div className="flex shrink-0 items-center self-center px-1">{trailing}</div>}
            </div>

            {tabs.map((tab) => {
                const selected = tab.id === selectedId;

                return (
                    <div
                        key={tab.id}
                        role="tabpanel"
                        id={panelId(tab.id)}
                        aria-labelledby={tabId(tab.id)}
                        hidden={!selected}
                        // Focusable, so Tab moves from the tab to the panel even
                        // when the panel's content has nothing focusable.
                        tabIndex={0}
                        className={selected
                            ? "flex min-h-0 flex-1 flex-col focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-blue-500"
                            : undefined}
                    >
                        {tab.content}
                    </div>
                );
            })}
        </div>
    );
}

export default Tabs;
