"use client";

import { useT } from "@/lib/i18n";
import type { AssemblyLiteral } from "@/lib/simulator/ExecutionEvent";

// The literal table (LITTAB, Beck 2.3.1): every literal the assembler put in a pool.
export type LiteralTableProps = {
    literals: AssemblyLiteral[];
};

const hex6 = (value: number) => (value >>> 0).toString(16).toUpperCase().padStart(6, "0").slice(-6);

export function LiteralTable({ literals }: LiteralTableProps) {
    const t = useT();
    return (
        <div className="max-h-[45%] shrink-0 overflow-auto border-t border-zinc-800 px-3 pb-3">
            <h3 className="pt-2 pb-1 text-xs font-semibold uppercase tracking-wide text-zinc-400">{t("asm.literalTable")}</h3>
            <table aria-label={t("asm.literalTable")} className="w-full text-xs">
                <thead className="sticky top-0 bg-zinc-900 text-left text-zinc-400">
                    <tr>
                        <th scope="col" className="py-1 font-medium">{t("asm.literal")}</th>
                        <th scope="col" className="py-1 font-medium">{t("asm.value")}</th>
                        <th scope="col" className="py-1 font-medium">{t("asm.length")}</th>
                        <th scope="col" className="py-1 font-medium">{t("asm.address")}</th>
                    </tr>
                </thead>
                <tbody className="font-mono">
                    {literals.map((literal, index) => (
                        <tr key={index} className="border-t border-zinc-800">
                            <td className="py-1 text-zinc-300">{literal.name}</td>
                            <td className="py-1 text-zinc-400">{literal.value}</td>
                            <td className="py-1 text-zinc-400">{literal.length}</td>
                            <td className="py-1 text-zinc-400">{hex6(literal.address)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

export default LiteralTable;
