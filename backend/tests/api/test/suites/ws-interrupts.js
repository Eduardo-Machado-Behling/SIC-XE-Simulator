// Interrupts on the simulator WebSocket: `interrupt <device>` raises the I/O interrupt of a device's
// channel, `timerbase <n>` sets the interval timer's time base, and typed input signals channel F.
// The PEND register (id 102) holds the pending set: class I 0x01, II 0x02, III 0x04, channel c 0x100 << c.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { sessionWithProject } from '../support/fixtures.js';
import { openSimulator } from './ws-macros.js';

const IO_PROGRAM = `PROG START 0
 LPS ENAB
NEXT LDA #1
 LDA #2
 HALT
ENAB WORD 0x801000
 WORD NEXT
 RESB 24
 ORG 0x190
 WORD 0x800000
 WORD HAND
 ORG 0x200
HAND HALT
 END PROG
`;

async function openLoaded(ctx, source) {
  const { sessionId, projectId } = await sessionWithProject(ctx.api, {
    name: 'Interrupts',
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
const pendWrites = (events) => events.filter((event) => event.type === 'RegisterWrite' && event.name === 'PEND');

export default function wsInterrupts(ctx) {
  describe('interrupts over the simulator WebSocket', () => {
    it('raises the channel of a device and answers with the pending set', async () => {
      const client = await openLoaded(ctx, IO_PROGRAM);
      try {
        const first = await client.command('interrupt 10');
        assert.equal(first.result.pending, 0x200);
        assert.equal(pendWrites(first.result.events).length, 1);

        const second = await client.command('interrupt F1');
        assert.equal(second.result.pending, 0x200 | 0x800000);

        const again = await client.command('interrupt 1');           // one hex digit: device 01, channel 0
        assert.equal(again.result.pending, 0x200 | 0x800000 | 0x100);
      } finally {
        client.close();
      }
    });

    it('takes the interrupt when class IV is unmasked, with the entry in the batch', async () => {
      const client = await openLoaded(ctx, IO_PROGRAM);
      try {
        await client.command('step');                                // LPS: class IV unmasked now
        await client.command('interrupt 10');
        const run = await client.command('step 10');
        const taken = run.result.find((event) => event.type === 'InterruptTaken');
        assert.deepEqual({ class: taken.class, icode: taken.icode, to: taken.to }, { class: 4, icode: 1, to: 0x200 });
        assert.equal(count(run.result, 'ProgramHalted'), 1);
      } finally {
        client.close();
      }
    });

    it('refuses a device that is not 1 or 2 hex digits', async () => {
      const client = await openLoaded(ctx, IO_PROGRAM);
      try {
        for (const text of ['interrupt G1', 'interrupt', 'interrupt 123', 'interrupt  1', 'interrupt -1']) {
          const response = await client.command(text);
          assert.ok(response.error, `${text} must fail`);
          assert.match(response.error.detail, /interrupt takes a device number from 00 to FF/);
        }
      } finally {
        client.close();
      }
    });

    it('accepts a time base from 1 to 1000000 and refuses the rest', async () => {
      const client = await openLoaded(ctx, IO_PROGRAM);
      try {
        for (const text of ['timerbase 5', 'timerbase 1', 'timerbase 1000000']) {
          const response = await client.command(text);
          assert.deepEqual(response.result, [], `${text}: ${JSON.stringify(response)}`);
        }
        for (const text of ['timerbase 0', 'timerbase 1000001', 'timerbase', 'timerbase abc', 'timerbase 1.5', 'timerbase 99999999']) {
          const response = await client.command(text);
          assert.ok(response.error, `${text} must fail`);
          assert.match(response.error.detail, /timerbase takes a whole number from 1 to 1000000/);
        }
      } finally {
        client.close();
      }
    });

    it('signals channel F when input is typed', async () => {
      const client = await openLoaded(ctx, IO_PROGRAM);
      try {
        const sent = await client.command('input A');
        const writes = pendWrites(sent.result);
        assert.equal(writes.length, 1);
        assert.deepEqual(writes[0].value, [0x80, 0, 0]);
      } finally {
        client.close();
      }
    });

    it('stops with a message when the CPU idles with I/O interrupts masked', async () => {
      const idle = IO_PROGRAM.replace('0x801000', '0xC00000');
      const client = await openLoaded(ctx, idle);
      try {
        await client.command('step');                                // LPS: idle, class IV masked
        const response = await client.command('step 10');
        assert.ok(response.error, JSON.stringify(response));
        assert.match(response.error.detail, /CPU idle with I\/O interrupts masked/);
      } finally {
        client.close();
      }
    });

    it('wakes an idle CPU with an interrupt command', async () => {
      const idle = IO_PROGRAM.replace('0x801000', '0xC01000');
      const client = await openLoaded(ctx, idle);
      try {
        await client.command('step');
        const polled = await client.command('step 10');
        assert.equal(count(polled.result, 'CpuIdle'), 1);
        assert.equal(count(polled.result, 'InstructionExecuted'), 0);
        const quiet = await client.command('step 10');
        assert.deepEqual(quiet.result, []);

        await client.command('interrupt 10');
        const woken = await client.command('step 10');
        assert.equal(count(woken.result, 'InterruptTaken'), 1);
        assert.equal(count(woken.result, 'ProgramHalted'), 1);
      } finally {
        client.close();
      }
    });
  });
}
