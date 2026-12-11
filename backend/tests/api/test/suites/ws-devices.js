// `device attach|detach|set` on the simulator WebSocket: latch and clock devices a client
// attaches by number. RD on a latch never waits; load and clear detach every device.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { sessionWithProject } from '../support/fixtures.js';
import { openSimulator } from './ws-macros.js';

// Reads the latch at device 10 in a loop: it must never wait for input.
const POLL = ['P START 0', 'LOOP RD PAD', ' J LOOP', "PAD BYTE X'10'", ' END P', ''].join('\n');
const USAGE = 'device takes: attach <dd> latch|clock, detach <dd>, set <dd> <hh>';

async function openLoaded(ctx, source = POLL) {
  const { sessionId, projectId } = await sessionWithProject(ctx.api, {
    name: 'Devices',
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

const lastA = (events) => events.filter((event) => event.type === 'RegisterWrite' && event.name === 'A').at(-1)?.value;

export default function wsDevices(ctx) {
  describe('devices over the simulator WebSocket', () => {
    it('attaches, sets and detaches, answering with the attached list each time', async () => {
      const client = await openLoaded(ctx);
      try {
        const attach = await client.command('device attach 10 latch');
        assert.deepEqual(attach.result, { devices: [{ device: 0x10, kind: 'latch', value: 0 }] });
        const clock = await client.command('device attach 2a clock');
        assert.deepEqual(clock.result.devices, [
          { device: 0x10, kind: 'latch', value: 0 }, { device: 0x2a, kind: 'clock', value: 0 },
        ]);
        const set = await client.command('device set 10 A5');
        assert.equal(set.result.devices[0].value, 0xa5);
        const detach = await client.command('device detach 2A');
        assert.deepEqual(detach.result.devices, [{ device: 0x10, kind: 'latch', value: 0xa5 }]);
      } finally {
        client.close();
      }
    });

    it('lets RD read the latest latch value inside step 100 without ever waiting', async () => {
      const client = await openLoaded(ctx);
      try {
        await client.command('device attach 10 latch');
        await client.command('device set 10 7F');
        const run = await client.command('step 100');
        assert.ok(Array.isArray(run.result), JSON.stringify(run));
        assert.equal(run.result.filter((event) => event.type === 'InstructionExecuted').length, 100);
        assert.equal(run.result.filter((event) => event.type === 'InputRequested').length, 0);
        assert.deepEqual(lastA(run.result), [0, 0, 0x7f]);
        await client.command('device set 10 01');
        const again = await client.command('step 2');
        assert.deepEqual(lastA(again.result), [0, 0, 0x01]);
      } finally {
        client.close();
      }
    });

    it('reports every error with its exact message', async () => {
      const client = await openLoaded(ctx);
      try {
        const reply = async (text) => (await client.command(text)).error?.detail;
        assert.equal(await reply('device attach F1 latch'), 'device F1 and 05 are reserved for the terminal');
        assert.equal(await reply('device attach 05 clock'), 'device F1 and 05 are reserved for the terminal');
        assert.equal(await reply('device detach f1'), 'device F1 and 05 are reserved for the terminal');
        await client.command('device attach 1b latch');
        assert.equal(await reply('device attach 1B clock'), 'device 1B is already attached');
        assert.equal(await reply('device detach 30'), 'device 30 is not attached');
        assert.equal(await reply('device set 30 01'), 'device 30 is not attached');
        for (const bad of ['device', 'device attach', 'device attach 1 latch', 'device attach 100 latch', 'device attach 10 joystick',
          'device attach zz latch', 'device set 10', 'device set 10 1', 'device set 10 GG', 'device detach', 'device frob 10']) {
          assert.equal(await reply(bad), USAGE, bad);
        }
      } finally {
        client.close();
      }
    });

    it('detaches every device on load and on clear, and keeps them on reset', async () => {
      const client = await openLoaded(ctx);
      try {
        await client.command('device attach 10 latch');
        await client.command('reset');
        assert.equal((await client.command('device set 10 01')).result.devices.length, 1, 'reset keeps devices');
        await client.command('load %main.asm');
        assert.equal((await client.command('device set 10 01')).error?.detail, 'device 10 is not attached');
        await client.command('device attach 10 latch');
        await client.command('clear');
        assert.equal((await client.command('device detach 10')).error?.detail, 'device 10 is not attached');
      } finally {
        client.close();
      }
    });
  });

  // The Controller's path end to end: set the latch, signal its channel, and the handler reads it.
  const PAD_PROGRAM = [
    'PROG START 0', ' LPS ENAB', 'WAIT J WAIT', 'ENAB WORD 0x801000', ' WORD WAIT', ' RESB 24',
    ' ORG 0x190', ' WORD 0x800000', ' WORD HAND', ' ORG 0x200',
    'HAND RD PAD', ' STA SAVED', ' HALT', "PAD BYTE X'10'", 'SAVED RESW 1', ' END PROG', '',
  ].join('\n');

  describe('a latch and an interrupt together', () => {
    it('takes the I/O interrupt of the latch device, and the handler reads the byte that was set', async () => {
      const client = await openLoaded(ctx, PAD_PROGRAM);
      try {
        await client.command('device attach 10 latch');
        await client.command('device set 10 05');
        await client.command('step');                                   // LPS: class IV unmasked
        const signal = await client.command('interrupt 10');
        assert.equal(signal.result.pending, 0x200);
        const run = await client.command('step 20');
        const taken = run.result.find((event) => event.type === 'InterruptTaken');
        assert.deepEqual({ class: taken.class, icode: taken.icode, to: taken.to }, { class: 4, icode: 1, to: 0x200 });
        assert.equal(run.result.filter((event) => event.type === 'InputRequested').length, 0, 'RD on a latch never waits');
        assert.equal(run.result.filter((event) => event.type === 'ProgramHalted').length, 1);
        assert.deepEqual(lastA(run.result), [0, 0, 0x05]);
      } finally {
        client.close();
      }
    });
  });
}
