// `step [<n>]` and `input [<text>]` on the simulator WebSocket: a batch of instructions that stops
// after HALT (reported once as ProgramHalted) or before an RD that waits for input.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { sessionWithProject } from '../support/fixtures.js';
import { openSimulator } from './ws-macros.js';

const HALTING = 'PROG START 0\n LDA #1\n ADD #2\n HALT\n END PROG\n';
// Reads a line from device F1 until X'00' and writes each byte to device 05, then HALT.
const ECHO = [
  'ECHO START 0', 'LOOP TD IN', ' JEQ LOOP', ' RD IN', ' COMP #0', ' JEQ DONE',
  ' WD OUT', ' J LOOP', 'DONE HALT', "IN BYTE X'F1'", "OUT BYTE X'05'", ' END ECHO', '',
].join('\n');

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

    describe('input and devices F1 and 05', () => {
      const bytesWritten = (events, device) =>
        events.filter((event) => event.type === 'DeviceWrite' && event.device === device).map((event) => event.byte);

      it('echoes the input line to device 05, then halts', async () => {
        const client = await openLoaded(ctx, ECHO);
        try {
          const wait = await client.command('step 1000');
          assert.equal(count(wait.result, 'InputRequested'), 1, 'RD waits for input');
          assert.equal(wait.result.find((event) => event.type === 'InputRequested').device, 0xf1);
          assert.equal(count(wait.result, 'ProgramHalted'), 0);

          const sent = await client.command('input OK');
          // The line signals channel F (device F1): the only events are that PEND write.
          assert.deepEqual(sent.result.map((event) => event.type), ["RegisterWrite"]);
          const run = await client.command('step 1000');
          assert.deepEqual(bytesWritten(run.result, 5), [79, 75]);
          assert.equal(count(run.result, 'ProgramHalted'), 1);
        } finally {
          client.close();
        }
      });

      it('sends only X\'00\' for an input with no text', async () => {
        const client = await openLoaded(ctx, ECHO);
        try {
          await client.command('step 1000');
          const sent = await client.command('input');
          assert.ok(sent.result, JSON.stringify(sent));
          const run = await client.command('step 1000');
          assert.deepEqual(bytesWritten(run.result, 5), []);
          assert.equal(count(run.result, 'ProgramHalted'), 1);
        } finally {
          client.close();
        }
      });

      it('keeps the spaces of the line, accepts Latin-1 and rejects other characters', async () => {
        const client = await openLoaded(ctx, ECHO);
        try {
          await client.command('step 1000');
          const accepted = await client.command('input  ç ');
          assert.ok(accepted.result, JSON.stringify(accepted));
          const run = await client.command('step 1000');
          assert.deepEqual(bytesWritten(run.result, 5), [0x20, 0xe7, 0x20]);

          const rejected = await client.command('input €');
          assert.ok(rejected.error, 'a character above U+00FF is rejected');
          assert.match(rejected.error.detail, /input must be Latin-1/);
        } finally {
          client.close();
        }
      });

      it('survives an input line of 10,000 characters', async () => {
        const client = await openLoaded(ctx, ECHO);
        try {
          await client.command('step 1000');
          const line = 'x'.repeat(10000);
          const sent = await client.command(`input ${line}`);
          assert.ok(sent.result, JSON.stringify(sent).slice(0, 200));
          const run = await client.command('step 1000');
          assert.ok(bytesWritten(run.result, 5).length > 0, 'the line reaches the program');
          assert.ok(bytesWritten(run.result, 5).every((byte) => byte === 0x78));
          const health = await ctx.api.raw('GET', '/health');
          assert.equal(health.status, 200, 'the server is still up');
        } finally {
          client.close();
        }
      });

      it('reports a device that is not connected as an error', async () => {
        const client = await openLoaded(ctx, 'P START 0\n WD D\nD BYTE X\'07\'\n END P\n');
        try {
          const response = await client.command('step');
          assert.ok(response.error, JSON.stringify(response));
          assert.match(response.error.detail, /device 07 is not connected/);
        } finally {
          client.close();
        }
      });
    });
  });
}
