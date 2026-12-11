// `back` on the simulator WebSocket: undoes the last executed instruction and answers with a
// StepBack event that carries the restored writes, then the preview of the restored PC.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { sessionWithProject } from '../support/fixtures.js';
import { openSimulator } from './ws-macros.js';

const PROGRAM = 'PROG START 0\n LDA #1\n ADD #2\n HALT\n END PROG\n';

/** A new SIC-XE project holding `source` as main.asm, loaded on a fresh connection. */
async function openLoaded(ctx, source) {
  const { sessionId, projectId } = await sessionWithProject(ctx.api, {
    name: 'Back',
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

export default function wsStepBack(ctx) {
  describe('back over the simulator WebSocket', () => {
    it('undoes one instruction and shows the restored PC', async () => {
      const client = await openLoaded(ctx, PROGRAM);
      try {
        await client.command('step');
        await client.command('step');
        const response = await client.command('back');
        assert.ok(Array.isArray(response.result), JSON.stringify(response));

        const stepBacks = response.result.filter((event) => event.type === 'StepBack');
        assert.equal(stepBacks.length, 1);
        assert.ok(stepBacks[0].writes.length > 0);
        for (const write of stepBacks[0].writes) {
          assert.ok(['RegisterWrite', 'MemoryWrite'].includes(write.type), write.type);
        }
        // ADD wrote A = 3; stepping back writes the old A = 1 as the new value.
        const a = stepBacks[0].writes.find((write) => write.type === 'RegisterWrite' && write.name === 'A');
        assert.deepEqual(a.value, [0, 0, 1]);
        assert.deepEqual(a.old_value, [0, 0, 3]);

        const last = response.result.at(-1);
        assert.equal(last.type, 'InstructionFetched');
        assert.equal(last.preview, true);
        assert.equal(last.address, 3, 'the preview is the ADD that runs next');
        const order = response.result.map((event) => event.type);
        assert.ok(order.indexOf('StepBack') < order.lastIndexOf('InstructionFetched'));

        // Stepping on runs the same instruction again.
        const again = await client.command('step');
        assert.equal(again.result.filter((event) => event.type === 'InstructionExecuted').length, 1);
      } finally {
        client.close();
      }
    });

    it('says there is nothing to step back right after a load', async () => {
      const client = await openLoaded(ctx, PROGRAM);
      try {
        const response = await client.command('back');
        assert.ok(response.error, JSON.stringify(response));
        assert.match(response.error.detail, /nothing to step back/);
        const again = await client.command('back');
        assert.match(again.error.detail, /nothing to step back/);
      } finally {
        client.close();
      }
    });

    it('does not step back past a reset', async () => {
      const client = await openLoaded(ctx, PROGRAM);
      try {
        await client.command('step');
        await client.command('reset');
        const response = await client.command('back');
        assert.ok(response.error, JSON.stringify(response));
        assert.match(response.error.detail, /nothing to step back/);
      } finally {
        client.close();
      }
    });

    it('steps back from HALT and runs it again', async () => {
      const client = await openLoaded(ctx, PROGRAM);
      try {
        const run = await client.command('step 10');
        assert.equal(run.result.filter((event) => event.type === 'ProgramHalted').length, 1);
        const back = await client.command('back');
        assert.ok(back.result, JSON.stringify(back));
        const again = await client.command('step 10');
        assert.equal(again.result.filter((event) => event.type === 'ProgramHalted').length, 1);
      } finally {
        client.close();
      }
    });

    it('keeps a device signal that arrived after the instruction it undoes', async () => {
      const program = [
        'PROG START 0', ' LPS ENAB', 'NEXT LDA #1', ' LDA #2', ' HALT', 'ENAB WORD 0x801000', ' WORD NEXT',
        ' RESB 24', ' ORG 0x190', ' WORD 0x800000', ' WORD HAND', ' ORG 0x200', 'HAND HALT', ' END PROG', '',
      ].join('\n');
      const client = await openLoaded(ctx, program);
      try {
        await client.command('step 2');                              // LPS, LDA #1
        await client.command('interrupt 10');
        const back = await client.command('back');
        assert.ok(back.result, JSON.stringify(back));
        const pend = back.result.filter((event) => event.type === 'RegisterWrite' && event.name === 'PEND').at(-1);
        assert.deepEqual(pend.value, [0, 2, 0], 'channel 1 is pending again after the step back');

        const step = await client.command('step');
        const taken = step.result.find((event) => event.type === 'InterruptTaken');
        assert.equal(taken.class, 4);
        assert.equal(step.result.filter((event) => event.type === 'InstructionExecuted').length, 0);
      } finally {
        client.close();
      }
    });
  });
}
