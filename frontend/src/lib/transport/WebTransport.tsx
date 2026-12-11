import { loadCommand } from "@/lib/transport/loadCommand";
import type { BreakpointSpec } from "@/lib/simulator/breakpoints";
import {
    LoadProjectResponse,
    SimulatorCommandError,
    SimulatorProblem,
    SimulatorTransport,
} from "@/lib/transport/SimulatorTransport";
import { ExecutionEvent, expandLeanResult, normalizeExecutionEvents } from "@/lib/simulator/ExecutionEvent";

type Request = {
    id: string;
    type: string;
    payload?: unknown;
};

type Response<T = unknown> = {
    id: string;
    result?: T;
    error?: string | (SimulatorProblem & { events?: unknown; lean?: unknown });
};

type EventBatchResponse = {
    events: unknown;
    from: number;
    to: number;
};

type PendingRequest = {
    resolve: (value: unknown) => void;
    reject: (reason?: unknown) => void;
};

export class WebTransport implements SimulatorTransport {
    private socket: WebSocket | null = null;
    private connection: Promise<void> | null = null;

    private readonly httpUrl: string;
    private readonly wsUrl: string;

    private pending = new Map<string, PendingRequest>();

    private normalizeEventBatch(batch: unknown): ExecutionEvent[] {
        if (
            !batch ||
            typeof batch !== "object" ||
            !Array.isArray((batch as EventBatchResponse).events) ||
            !Number.isInteger((batch as EventBatchResponse).from) ||
            !Number.isInteger((batch as EventBatchResponse).to)
        ) {
            throw new TypeError("Invalid execution event batch response");
        }

        return normalizeExecutionEvents((batch as EventBatchResponse).events);
    }

    constructor(readonly baseUrl: string) {
        const normalized = baseUrl.includes("://") ? baseUrl : `http://${baseUrl}`;
        const base = new URL(normalized);
        this.httpUrl = `${base.protocol}//${base.host}`;
        const socketProtocol = base.protocol === "https:" ? "wss:" : "ws:";
        this.wsUrl = `${socketProtocol}//${base.host}/ws`;
    }

    async connect(): Promise<void> {
        // Already connected.
        if (this.socket?.readyState === WebSocket.OPEN) {
            return;
        }

        // Another caller is already establishing the connection.
        // Reuse that promise instead of creating another WebSocket.
        if (this.connection) {
            return this.connection;
        }

        this.connection = new Promise<void>((resolve, reject) => {
            const socket = new WebSocket(this.wsUrl);

            this.socket = socket;

            socket.onopen = () => {
                if (this.socket !== socket) {
                    return;
                }

                this.connection = null;
                resolve();
            };

            socket.onmessage = (event) => {
                this.handleMessage(event.data);
            };

            socket.onerror = () => {
                if (this.socket === socket) {
                    this.socket = null;
                }

                this.connection = null;

                reject(
                    new Error("Failed to connect to simulator"),
                );
            };

            socket.onclose = () => {
                if (this.socket !== socket) {
                    return;
                }

                this.socket = null;
                this.connection = null;

                this.rejectPending(
                    new Error("Simulator connection closed"),
                );
            };
        });

        return this.connection;
    }

    disconnect(): void {
        const socket = this.socket;

        this.socket = null;
        this.connection = null;

        if (socket) {
            socket.close();
        }

        this.rejectPending(
            new Error("Simulator disconnected"),
        );
    }


    private handleMessage(data: string): void {
        let response: Response;

        try {
            response = JSON.parse(data) as Response;
        } catch {
            console.error(
                "Invalid WebSocket response:",
                data,
            );
            return;
        }

        const pending = this.pending.get(response.id);

        if (!pending) {
            console.warn(
                `Received response for unknown request: ${response.id}`,
            );
            return;
        }

        this.pending.delete(response.id);

        if (typeof response.error === "string") {
            pending.reject(new Error(response.error));
            return;
        }

        if (response.error) {
            const { events: rawEvents, lean: rawLean, ...problem } = response.error;
            let events: ExecutionEvent[] | null = null;
            if (rawLean !== undefined) {
                // The error of a lean batch carries the lean form of what ran before it failed.
                try {
                    events = expandLeanResult(rawLean);
                } catch (error) {
                    console.error("Invalid lean summary attached to simulator error:", error);
                }
            } else if (Array.isArray(rawEvents)) {
                try {
                    events = normalizeExecutionEvents(rawEvents);
                } catch (error) {
                    console.error("Invalid events attached to simulator error:", error);
                }
            }
            pending.reject(new SimulatorCommandError(problem, events));
            return;
        }

        pending.resolve(response.result);
    }

    private rejectPending(error: Error): void {
        for (const { reject } of this.pending.values()) {
            reject(error);
        }

        this.pending.clear();
    }

    private async send<T>(message: string): Promise<T> {
        await this.connect();

        const socket = this.socket;

        if (
            !socket ||
            socket.readyState !== WebSocket.OPEN
        ) {
            throw new Error(
                "Simulator is not connected",
            );
        }

        const id = crypto.randomUUID();

        return new Promise<T>((resolve, reject) => {
            this.pending.set(id, {
                resolve: (value) => {
                    resolve(value as T);
                },
                reject,
            });

            const request: Request = {
                id,
                type: "command",
                payload: message,
            };

            socket.send(JSON.stringify(request));
        });
    }

    private async request<T>(
        path: string,
        options: RequestInit = {},
    ): Promise<T> {
        const response = await fetch(
            `${this.httpUrl}${path}`,
            {
                ...options,
                headers: {
                    "Content-Type": "application/json",
                    ...options.headers,
                },
            },
        );

        const text = await response.text();

        const body = text
            ? JSON.parse(text)
            : null;

        if (!response.ok) {
            throw new Error(
                body?.error ?? `HTTP ${response.status}`,
            );
        }

        return body as T;
    }

    async architectures(): Promise<string[]> {
        return this.request<string[]>("/simulator/architectures");
    }

    async step(count?: number, lean = false): Promise<ExecutionEvent[]> {
        const command = (count === undefined ? "step" : `step ${count}`) + (lean ? " lean" : "");
        const answer = await this.send<unknown>(command);
        // A lean batch answers a summary; the events it stands for are rebuilt here.
        return lean ? expandLeanResult(answer) : normalizeExecutionEvents(answer);
    }

    async undoLimit(): Promise<number> {
        const answer = await this.send<{ limit?: unknown }>("undolimit");
        if (typeof answer?.limit !== "number" || !Number.isInteger(answer.limit) || answer.limit < 0) {
            throw new TypeError("Invalid undo limit from the simulator");
        }
        return answer.limit;
    }

    async input(text: string): Promise<ExecutionEvent[]> {
        const command = text === "" ? "input" : `input ${text}`;
        return normalizeExecutionEvents(await this.send<unknown>(command));
    }

    async device(args: string): Promise<unknown> {
        return this.send<unknown>(`device ${args}`);
    }

    async poke(address: number, bytes: number[]): Promise<ExecutionEvent[]> {
        const hex = bytes.map((byte) => byte.toString(16).toUpperCase().padStart(2, "0")).join("");
        return normalizeExecutionEvents(await this.send<unknown>(`poke ${address.toString(16).toUpperCase()} ${hex}`));
    }

    async stepBack(): Promise<ExecutionEvent[]> {
        return normalizeExecutionEvents(await this.send<unknown>("back"));
    }

    async setBreakpoints(specs: BreakpointSpec[]): Promise<number[]> {
        const result = await this.send<{ addresses?: unknown }>(`breakpoints ${JSON.stringify(specs)}`);
        const addresses = result?.addresses;
        if (!Array.isArray(addresses) || !addresses.every((address) => Number.isInteger(address))) {
            throw new TypeError("Invalid breakpoint addresses from the simulator");
        }
        return addresses as number[];
    }

    async interrupt(device: number, count = 1): Promise<{ pending: number; events: ExecutionEvent[] }> {
        const result = await this.send<{ pending?: unknown; events?: unknown }>(
            `interrupt ${device.toString(16).toUpperCase()}${count > 1 ? ` ${count}` : ""}`,
        );
        if (typeof result?.pending !== "number") throw new TypeError("Invalid interrupt answer from the simulator");
        return { pending: result.pending, events: normalizeExecutionEvents(result.events) };
    }

    async timerBase(instructions: number): Promise<ExecutionEvent[]> {
        return normalizeExecutionEvents(await this.send<unknown>(`timerbase ${instructions}`));
    }

    async reset(): Promise<ExecutionEvent[]> {
        return this.normalizeEventBatch(await this.send<unknown>("reset"));
    }

    async clear(): Promise<ExecutionEvent[]> {
        return this.normalizeEventBatch(await this.send<unknown>("clear"));
    }

    async loadProject(
        sessionId: string,
        projectId: string,
    ): Promise<LoadProjectResponse> {
        return this.send<LoadProjectResponse>(
            `load $${sessionId}/${projectId}`,
        );
    }

    async loadFile(file: string): Promise<ExecutionEvent[]> {
        return this.loadFiles([file], 0);
    }

    async loadFiles(files: string[], loadAddress: number, relocateInLinker = false): Promise<ExecutionEvent[]> {
        const batch = await this.send<unknown>(loadCommand(files, loadAddress, relocateInLinker));
        return this.normalizeEventBatch(batch);
    }

}
