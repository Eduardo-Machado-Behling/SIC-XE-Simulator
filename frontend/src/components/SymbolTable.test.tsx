import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SymbolTable } from "@/components/SymbolTable";
import type { AssemblyLiteral } from "@/lib/simulator/ExecutionEvent";

describe("SymbolTable", () => {
    it("says no symbol table is available, without claiming nothing was run", () => {
        // null also follows a run whose events carried no symbol table, so the
        // message must hold both before and after a run.
        render(<SymbolTable symbols={null} />);

        expect(screen.queryByRole("table")).toBeNull();
        const message = screen.getByRole("status").textContent;
        expect(message).toMatch(/no symbol table/i);
        expect(message).not.toMatch(/nothing assembled|run an/i);
    });

    it("says so when the assembled program defines no symbols", () => {
        render(<SymbolTable symbols={[]} />);

        expect(screen.queryByRole("table")).toBeNull();
        expect(screen.getByRole("status").textContent).toMatch(/no symbols/i);
    });

    it("lists each symbol with its address in hexadecimal, in the order received", () => {
        render(
            <SymbolTable
                symbols={[
                    { name: "FIRST", value: 0x1000 },
                    { name: "LOOP", value: 0x1006 },
                    { name: "BUFFER", value: 0x36 },
                ]}
            />,
        );

        const rows = within(screen.getByRole("table", { name: "Symbol table" })).getAllByRole("row");
        const cells = rows.map((row) => within(row).queryAllByRole("cell").map((cell) => cell.textContent));

        expect(cells.filter((row) => row.length > 0)).toEqual([
            ["FIRST", "001000"],
            ["LOOP", "001006"],
            ["BUFFER", "000036"],
        ]);
    });

    it("labels the second column as a value, since EQU symbols are not addresses", () => {
        render(<SymbolTable symbols={[{ name: "LENGTH", value: 3 }]} />);

        expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Symbol", "Value"]);
    });

    it("shows negative values as 24-bit two's complement and keeps wide values whole", () => {
        render(
            <SymbolTable
                symbols={[
                    { name: "MINUS1", value: -1 },
                    { name: "MINUS26", value: -26 },
                    { name: "WIDE", value: 0x1000000 },
                ]}
            />,
        );

        const values = screen.getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell")[1].textContent);
        expect(values).toEqual(["FFFFFF", "FFFFE6", "1000000"]);
    });
});

describe("SymbolTable of a linked program", () => {
    it("groups the symbols by control section and file", () => {
        render(<SymbolTable symbols={[
            { name: "INICIO", value: 0x1003, section: "PROG", file: "main.asm" },
            { name: "VAL", value: 0x1006, section: "PROG", file: "main.asm" },
            { name: "SUBB", value: 0x1008, section: "SUBB", file: "sub.asm" },
            { name: "VAL", value: 0x100B, section: "SUBB", file: "sub.asm" },
        ]} />);
        const groups = screen.getAllByRole("rowheader").map((cell) => cell.textContent);
        expect(groups).toEqual(["PROG · main.asm", "SUBB · sub.asm"]);
        expect(screen.getAllByText("VAL")).toHaveLength(2);
    });

    it("looks as before when the symbols carry no section", () => {
        render(<SymbolTable symbols={[{ name: "FIRST", value: 0x1000 }]} />);
        expect(screen.queryAllByRole("rowheader")).toHaveLength(0);
    });
});

describe("SymbolTable literal table", () => {
    const literals: AssemblyLiteral[] = [
        { name: "=C'EOF'", value: "454F46", length: 3, address: 3, section: "P", file: "a.asm" },
        { name: "=X'05'", value: "05", length: 1, address: 0x1009, section: "P", file: "a.asm" },
    ];

    it("lists each literal with its value, length and address under the symbols", () => {
        render(<SymbolTable symbols={[{ name: "FIRST", value: 0 }]} literals={literals} />);

        const table = screen.getByRole("table", { name: "Literal table (LITTAB)" });
        const headers = within(table).getAllByRole("columnheader").map((cell) => cell.textContent);
        expect(headers).toEqual(["Literal", "Value", "Length", "Address"]);
        const rows = within(table).getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent));
        expect(rows).toEqual([
            ["=C'EOF'", "454F46", "3", "000003"],
            ["=X'05'", "05", "1", "001009"],
        ]);
        expect(screen.getByRole("table", { name: "Symbol table" })).toBeTruthy();
    });

    it("is not shown when the program has no literals", () => {
        render(<SymbolTable symbols={[{ name: "FIRST", value: 0 }]} literals={[]} />);
        expect(screen.queryByRole("table", { name: "Literal table (LITTAB)" })).toBeNull();
    });
});
