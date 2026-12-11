import { LoadProjectResponse, SimulatorTransport } from "@/lib/transport/SimulatorTransport";
import { WebTransport } from "@/lib/transport/WebTransport";
import { ExecutionEvent } from "@/lib/simulator/ExecutionEvent";
import { expandStepBack } from "@/lib/simulator/stepBack";
import type { BreakpointSpec } from "@/lib/simulator/breakpoints";
import { RegisterState } from "@/components/RegisterTable";
import { Dispatch, SetStateAction } from "react";
import { simulatorBaseUrl } from "@/lib/transport/urls";



export class Simulator {

    public static get(): Simulator {
        if (!this.instance) {
            this.instance = new Simulator();
        }

        return this.instance
    }

    public async step(count?: number, lean?: boolean): Promise<ExecutionEvent[]> {
        return this.transport!.step(count, lean);
    }
    public async undoLimit(): Promise<number> {
        return this.transport!.undoLimit();
    }
    public async input(text: string): Promise<ExecutionEvent[]> {
        return this.transport!.input(text);
    }
    /** `device <args>`: attach, detach or set a device; answers the attached list. */
    public async device(args: string): Promise<unknown> {
        return this.transport!.device(args);
    }
    /** Writes bytes into memory (`poke`), answering the MemoryWrite events. */
    public async poke(address: number, bytes: number[]): Promise<ExecutionEvent[]> {
        return this.transport!.poke(address, bytes);
    }
    public async stepBack(): Promise<ExecutionEvent[]> {
        return expandStepBack(await this.transport!.stepBack());
    }
    public async setBreakpoints(specs: BreakpointSpec[]): Promise<number[]> {
        return this.transport!.setBreakpoints(specs);
    }
    public async interrupt(device: number, count = 1): Promise<{ pending: number; events: ExecutionEvent[] }> {
        return this.transport!.interrupt(device, count);
    }
    public async timerBase(instructions: number): Promise<ExecutionEvent[]> {
        return this.transport!.timerBase(instructions);
    }
    public async reset(): Promise<ExecutionEvent[]> {
        return this.transport!.reset();
    }
    public async clear(): Promise<ExecutionEvent[]> {
        return this.transport!.clear();
    }

    resolve(
        steps: ExecutionEvent[],
        setMemory: Dispatch<SetStateAction<Map<number, number>>>,
        setRegisters: Dispatch<SetStateAction<RegisterState[]>>
    ) {
        setMemory((memory) => {
            const next = new Map(memory);

            for (const step of steps) {
                if (step.type === "MemoryCleared") {
                    next.clear();
                    continue;
                }
                if (step.type !== "MemoryWrite")
                    continue;

                step.bytes.forEach((value, i) => {
                    next.set(step.address + i, value);
                });
            }

            return next;
        });

        setRegisters((registers) => {
            const next = registers.map((register) => ({ ...register }));

            for (const step of steps) {
                if (step.type !== "RegisterWrite")
                    continue;

                const index = next.findIndex(
                    (register) => register.name === step.name
                );

                if (index === -1) {
                    console.warn(`Unknown register: ${step.name}`);
                    continue;
                }

                next[index].value = step.value;
            }

            return next;
        });
    }

    public async architectures(): Promise<string[]> {
        return this.transport!.architectures();
    }

    public async loadProject(sessionId: string, projectId: string): Promise<LoadProjectResponse> {
        return this.transport!.loadProject(sessionId, projectId);
    }

    public loadFile(file: string): Promise<ExecutionEvent[]> {
        return this.transport!.loadFile(file)
    }

    public loadFiles(files: string[], loadAddress: number, relocateInLinker = false): Promise<ExecutionEvent[]> {
        return this.transport!.loadFiles(files, loadAddress, relocateInLinker);
    }

    private constructor() {
        if (this.is_web()) {
            this.transport = new WebTransport(this.get_url());
            this.transport.connect();
        }
    }

    //TODO: temp
    private is_web() {
        return true;
    }

    private get_url() {
        return simulatorBaseUrl();
    }


    private static instance: Simulator | null = null;
    private transport: SimulatorTransport | null = null;
};
