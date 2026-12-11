// `step <n> lean`: a continuous run is answered with a summary instead of every event: the final value of
// each register that changed, the memory written (coalesced into ranges), and only the events a client
// acts on. Step Back (the `undoable` count) and the errors keep working.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { sessionWithProject } from '../support/fixtures.js';
import { openSimulator } from './ws-macros.js';

const PROGRAM = [
  'PROG START 0', ' LDA #5', 'LOOP ADD #1', ' STA RES', ' STA RES2', ' COMP #40', ' JLT LOOP',
  ' LDX #7', ' LDS #0', ' HALT', 'RES WORD 0', 'RES2 WORD 0', ' END PROG', '',
].join('\n');

async function openLoaded(ctx, source) {
  const { sessionId, projectId } = await sessionWithProject(ctx.api, {
    name: 'Lean',
    architecture: 'SIC-XE',
    files: { 'main.asm': source },
  });
  const client = await openSimulator(ctx.server.wsUrl);
  const project = await client.command(`load $${sessionId}/${projectId}`);
  assert.ok(project.result, `load $ failed: ${JSON.stringify(project.error)}`);
  const loaded = await client.command('load %main.asm');
  assert.ok(loaded.result, `load failed: ${JSON.stringify(loaded.error)}`);
  return client;
}

// What a client that applies every event of a full batch ends up with.
function replay(events) {
  const registers = new Map();
  const firsts = new Map();
  const memory = new Map();
  for (const event of events) {
    if (event.type === 'RegisterWrite') {
      if (!firsts.has(event.name)) firsts.set(event.name, event.old_value);
      registers.set(event.name, event.value);
    } else if (event.type === 'MemoryWrite') {
      event.value.forEach((byte, index) => memory.set(event.address + index, byte));
    }
  }
  const changed = {};
  for (const [name, value] of registers) {
    if (JSON.stringify(value) !== JSON.stringify(firsts.get(name))) changed[name] = value;
  }
  return { registers: changed, memory };
}

function expandRanges(ranges) {
  const memory = new Map();
  for (const [address, bytes] of ranges) bytes.forEach((byte, index) => memory.set(address + index, byte));
  return memory;
}

const count = (events, type) => events.filter((event) => event.type === type).length;

export default function wsLean(ctx) {
  describe('step <n> lean over the simulator WebSocket', () => {
    it('answers a summary that equals the replay of the full batch', async () => {
      const full = await openLoaded(ctx, PROGRAM);
      const lean = await openLoaded(ctx, PROGRAM);
      try {
        const batch = await full.command('step 500');
        const summary = await lean.command('step 500 lean');
        assert.ok(summary.result, JSON.stringify(summary));
        assert.equal(summary.result.lean, true);
        assert.equal(summary.result.executed, count(batch.result, 'InstructionExecuted'));

        const replayed = replay(batch.result);
        assert.deepEqual(summary.result.registers, replayed.registers);
        assert.deepEqual(expandRanges(summary.result.memory), replayed.memory);
      } finally {
        full.close();
        lean.close();
      }
    });

    it('merges adjacent writes into sorted ranges and lists only registers that changed', async () => {
      const client = await openLoaded(ctx, PROGRAM);
      try {
        const { result } = await client.command('step 500 lean');
        // RES and RES2 are two words in a row: one range of 6 bytes.
        const res = result.memory.filter(([address, bytes]) => bytes.length === 6);
        assert.equal(res.length, 1, JSON.stringify(result.memory));
        assert.deepEqual(res[0][1], [0, 0, 40, 0, 0, 40]);
        const addresses = result.memory.map(([address]) => address);
        assert.deepEqual(addresses, [...addresses].sort((a, b) => a - b));
        // LDS #0 wrote S back to 0: it is not listed. X, A and PC are.
        assert.ok(!('S' in result.registers));
        assert.deepEqual(result.registers.X, [0, 0, 7]);
        assert.deepEqual(result.registers.A, [0, 0, 40]);
        assert.ok('PC' in result.registers);
      } finally {
        client.close();
      }
    });

    it('lists the events a client acts on and no others, with only the last preview', async () => {
      const client = await openLoaded(ctx, PROGRAM);
      try {
        const stopped = await client.command('step 10 lean');
        assert.equal(stopped.result.events.length, 1);
        assert.equal(stopped.result.events[0].type, 'InstructionFetched');
        assert.equal(stopped.result.events[0].preview, true);

        const rest = await client.command('step 500 lean');
        assert.deepEqual(rest.result.events.map((event) => event.type), ['ProgramHalted']);
        assert.equal(rest.result.executed, 179 - 10);
      } finally {
        client.close();
      }
    });

    it('keeps output, interrupts and an input request in the summary', async () => {
      const program = [
        'PROG START 0', ' LPS ENAB', 'GO SVC 3', 'LOOP CLEAR $A', ' RD IN', ' COMP #0', ' JEQ DONE', ' WD OUT', ' J LOOP',
        'DONE HALT', "IN BYTE X'F1'", "OUT BYTE X'05'", 'ENAB WORD 0x808000', ' WORD GO', ' RESB 24', ' ORG 0x100',
        ' WORD 0x800000', ' WORD HAND', ' ORG 0x200', 'HAND LPS 0x106', ' END PROG', '',
      ].join('\n');
      const client = await openLoaded(ctx, program);
      try {
        const first = await client.command('step 100 lean');
        assert.ok(first.result, JSON.stringify(first));
        const types = first.result.events.map((event) => event.type);
        assert.ok(types.includes('InterruptTaken'), types.join());
        assert.ok(types.includes('InputRequested'), types.join());

        await client.command('input OK');
        const run = await client.command('step 300 lean');
        const written = run.result.events.filter((event) => event.type === 'DeviceWrite').map((event) => event.byte);
        assert.deepEqual(written, [79, 75]);
        assert.equal(count(run.result.events, 'ProgramHalted'), 1);
      } finally {
        client.close();
      }
    });

    it('says how many instructions Step Back can still undo', async () => {
      const client = await openLoaded(ctx, PROGRAM);
      try {
        assert.equal((await client.command('step 30 lean')).result.undoable, 30);
        assert.equal((await client.command('step 30 lean')).result.undoable, 60);
        const back = await client.command('back');
        assert.ok(back.result, JSON.stringify(back));
      } finally {
        client.close();
      }
    });

    it('accepts up to 20000 instructions and refuses the rest', async () => {
      const client = await openLoaded(ctx, PROGRAM);
      try {
        for (const text of ['step 0 lean', 'step 20001 lean']) {
          const response = await client.command(text);
          assert.ok(response.error, `${text} must fail`);
          assert.match(response.error.detail, /step count must be between 1 and 20000/);
        }
        const big = await client.command('step 20000 lean');
        assert.ok(big.result, JSON.stringify(big.error));
        // The plain command keeps its own limit.
        const plain = await client.command('step 10001');
        assert.match(plain.error.detail, /step count must be between 1 and 10000/);
      } finally {
        client.close();
      }
    });

    it('sends a lean summary with an error, and the state it describes is in it', async () => {
      const program = 'P START 0\n LDA #9\n WD D\nD BYTE X\'07\'\n END P\n';
      const client = await openLoaded(ctx, program);
      try {
        const response = await client.command('step 100 lean');
        assert.match(response.error.detail, /device 07 is not connected/);
        assert.equal(response.error.lean.lean, true);
        assert.deepEqual(response.error.lean.registers.A, [0, 0, 9]);
        assert.equal(response.error.events, undefined);
      } finally {
        client.close();
      }
    });

    it('carries the memory a program writes in the PPU range', async () => {
      // The tile map is at 0x80000 (524288): the Screen redraws from these writes. The program stores a counter there in a loop.
      const program = ['P START 0', ' LDA #1', 'LOOP +STA TILE', ' ADD #1', ' J LOOP', 'TILE EQU 524288', ' END P', ''].join('\n');
      const client = await openLoaded(ctx, program);
      try {
        const response = await client.command('step 20000 lean');
        assert.ok(response.result, JSON.stringify(response.error));
        assert.equal(response.result.executed, 20000);
        const range = response.result.memory.find(([address, bytes]) => address <= 0x80000 && 0x80000 < address + bytes.length);
        assert.ok(range, `no memory range covers 0x80000: ${JSON.stringify(response.result.memory)}`);
        const [address, bytes] = range;
        const stored = bytes.slice(0x80000 - address, 0x80000 - address + 3);
        const a = response.result.registers.A;
        assert.equal(stored.length, 3);
        // The last STA stored A before the ADD that follows it, so the counter in memory is one behind A (or equal at a batch edge).
        const word = (b) => b[0] * 65536 + b[1] * 256 + b[2];
        assert.ok([0, 1].includes(word(a) - word(stored)), `memory ${word(stored)}, A ${word(a)}`);
      } finally {
        client.close();
      }
    });
  });
}
