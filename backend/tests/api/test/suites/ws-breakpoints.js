// `breakpoints <json>` on the simulator WebSocket: source lines resolve to addresses, and a batch
// of `step <n>` stops right before the instruction of such a line, with a BreakpointHit event.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { sessionWithProject } from '../support/fixtures.js';
import { openSimulator } from './ws-macros.js';

// LDA at 0 (line 2), ADD #2 at 3 (line 3), ADD #3 at 6 (line 4), HALT at 9 (line 5).
const PROGRAM = 'PROG START 0\n LDA #1\n ADD #2\n ADD #3\n HALT\n END PROG\n';

/** A new SIC-XE project holding `source` as main.asm, loaded on a fresh connection. */
async function openLoaded(ctx, source) {
  const { sessionId, projectId } = await sessionWithProject(ctx.api, {
    name: 'Breakpoints',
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

const count = (events, type) => events.filter((event) => event.type === type).length;
const specs = (...list) => `breakpoints ${JSON.stringify(list)}`;

export default function wsBreakpoints(ctx) {
  describe('breakpoints over the simulator WebSocket', () => {
    it('resolves a line to an address and stops before it', async () => {
      const client = await openLoaded(ctx, PROGRAM);
      try {
        const set = await client.command(specs({ file: 'main.asm', lines: [4] }));
        assert.deepEqual(set.result, { addresses: [6] });

        const first = await client.command('step 100');
        assert.equal(count(first.result, 'InstructionExecuted'), 2);
        const hit = first.result.find((event) => event.type === 'BreakpointHit');
        assert.equal(hit.address, 6);
        assert.equal(count(first.result, 'ProgramHalted'), 0);

        const second = await client.command('step 100');
        assert.equal(count(second.result, 'BreakpointHit'), 0, 'continuing runs the instruction first');
        assert.equal(count(second.result, 'ProgramHalted'), 1);
      } finally {
        client.close();
      }
    });

    it('keeps the breakpoints across a reload and clears them with an empty list', async () => {
      const client = await openLoaded(ctx, PROGRAM);
      try {
        await client.command(specs({ file: 'main.asm', lines: [3] }));
        await client.command('load %main.asm');
        const run = await client.command('step 100');
        assert.equal(run.result.find((event) => event.type === 'BreakpointHit')?.address, 3);

        const cleared = await client.command('breakpoints []');
        assert.deepEqual(cleared.result, { addresses: [] });
        await client.command('reset');
        const again = await client.command('step 100');
        assert.equal(count(again.result, 'BreakpointHit'), 0);
        assert.equal(count(again.result, 'ProgramHalted'), 1);
      } finally {
        client.close();
      }
    });

    it('resolves a line with no instruction to nothing', async () => {
      const client = await openLoaded(ctx, PROGRAM);
      try {
        const set = await client.command(specs({ file: 'main.asm', lines: [1, 6, 99] }, { file: 'other.asm', lines: [2] }));
        assert.deepEqual(set.result, { addresses: [] });
      } finally {
        client.close();
      }
    });

    it('refuses a payload that is not an array of {file, lines}', async () => {
      const client = await openLoaded(ctx, PROGRAM);
      try {
        await client.command(specs({ file: 'main.asm', lines: [4] }));
        for (const payload of ['breakpoints nope', 'breakpoints [{"file":1}]', 'breakpoints {"file":"main.asm"}',
          'breakpoints [{"file":"main.asm","lines":[0]}]', 'breakpoints [{"file":"main.asm","lines":["4"]}]']) {
          const response = await client.command(payload);
          assert.ok(response.error, `${payload} must fail`);
          assert.match(response.error.detail, /breakpoints must be a JSON array of \{file, lines\}/);
        }
        const run = await client.command('step 100');
        assert.equal(run.result.find((event) => event.type === 'BreakpointHit')?.address, 6, 'the old breakpoints stay');
      } finally {
        client.close();
      }
    });
  });
}
