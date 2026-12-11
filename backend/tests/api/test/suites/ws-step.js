// `step [<n>]` on the simulator WebSocket: a batch of instructions that stops after HALT and
// reports it once as a ProgramHalted event.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { sessionWithProject } from '../support/fixtures.js';
import { openSimulator } from './ws-macros.js';

const HALTING = 'PROG START 0\n LDA #1\n ADD #2\n HALT\n END PROG\n';

/** A new SIC-XE project holding `source` as main.asm, loaded on a fresh connection. */
async function openLoaded(ctx, source) {
  const { sessionId, projectId } = await sessionWithProject(ctx.api, {
    name: 'Step',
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

export default function wsStep(ctx) {
  describe('step <n> over the simulator WebSocket', () => {
    it('runs to HALT and reports it exactly once', async () => {
      const client = await openLoaded(ctx, HALTING);
      try {
        const response = await client.command('step 10');
        assert.ok(Array.isArray(response.result), JSON.stringify(response));
        assert.equal(count(response.result, 'ProgramHalted'), 1);
        assert.equal(count(response.result, 'InstructionExecuted'), 3);
        const after = await client.command('step 10');
        assert.deepEqual(after.result, [], 'nothing runs after HALT');
      } finally {
        client.close();
      }
    });

    it('rejects a count outside 1..10000', async () => {
      const client = await openLoaded(ctx, HALTING);
      try {
        for (const text of ['step 0', 'step 10001', 'step 999999']) {
          const response = await client.command(text);
          assert.ok(response.error, `${text} must fail`);
          assert.match(response.error.detail, /step count must be between 1 and 10000/);
        }
        const bad = await client.command('step -1');
        assert.ok(bad.error, 'a negative count is an unknown command');
      } finally {
        client.close();
      }
    });

    it('keeps plain step as a single instruction', async () => {
      const client = await openLoaded(ctx, HALTING);
      try {
        const response = await client.command('step');
        assert.equal(count(response.result, 'InstructionExecuted'), 1);
        assert.equal(count(response.result, 'ProgramHalted'), 0);
      } finally {
        client.close();
      }
    });
  });
}
