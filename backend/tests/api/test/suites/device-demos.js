// The two standalone programs of the Interrupts project, on the real backend: controller.asm prints the
// controller byte of every key press, timer.asm prints a count on every interval-timer interrupt.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  DEFAULT_CONTROLLER_SOURCE,
  DEFAULT_TIMER_SOURCE,
} from '../../../../../frontend/src/lib/simulator/defaultDeviceDemos.ts';
import { sessionWithProject } from '../support/fixtures.js';
import { openSimulator } from './ws-macros.js';

/** Loads `file` alone, attaches the project's Controller (10) and Clock (20); returns a small driver. */
async function open(ctx, file, source) {
  const { sessionId, projectId } = await sessionWithProject(ctx.api, { name: 'Demo', architecture: 'SIC-XE', files: { [file]: source } });
  const client = await openSimulator(ctx.server.wsUrl);
  const run = async (text) => {
    const response = await client.command(text);
    assert.ok(response.result, `${text}: ${response.error?.detail ?? JSON.stringify(response)}`);
    return response.result;
  };
  await run(`load $${sessionId}/${projectId}`);
  await run(`load %${file}`);
  await run('device attach 10 latch');
  await run('device attach 20 clock');
  let output = '';
  const take = (result) => {
    const events = result.events ?? (Array.isArray(result) ? result : []);
    for (const event of events) if (event.type === 'DeviceWrite' && event.device === 5) output += String.fromCharCode(event.byte);
    return events;
  };
  return {
    run: async (text) => take(await run(text)),
    output: () => output,
    close: () => client.close(),
  };
}

export default function deviceDemos(ctx) {
  describe('Interrupts project: standalone device demos', () => {
    it('controller.asm prints KEY and the byte of each press, ignores releases and Clock ticks', async () => {
      const demo = await open(ctx, 'controller.asm', DEFAULT_CONTROLLER_SOURCE);
      try {
        await demo.run('step 100');
        const idle = await demo.run('step 100');   // the backend announces the wait at the next step
        assert.ok(idle.some((event) => event.type === 'CpuIdle'), 'the program waits idle');
        for (const bits of ['01', '00', '90', '00']) {
          await demo.run(`device set 10 ${bits}`);
          await demo.run('interrupt 10');
          await demo.run('interrupt 20');   // a Clock tick in between changes nothing
          await demo.run('step 200');
        }
        assert.equal(demo.output(), 'KEY 01\nKEY 90\n');
      } finally {
        demo.close();
      }
    });

    it('timer.asm prints TIMER 1, 2, ... once per interval and keeps running', async () => {
      const demo = await open(ctx, 'timer.asm', DEFAULT_TIMER_SOURCE);
      try {
        for (let i = 0; i < 12; i += 1) {
          const events = await demo.run('step 100');
          assert.ok(!events.some((event) => event.type === 'ProgramHalted'), 'it never halts');
        }
        const lines = demo.output().split('\n').slice(0, -1);   // the last line may be unfinished
        // TIME is 100 timer ticks, and the handler's own instructions count too: one line per ~170.
        assert.ok(lines.length >= 5, `a line per interval: ${JSON.stringify(lines)}`);
        assert.deepEqual(lines, lines.map((_, i) => `TIMER ${i + 1}`));
      } finally {
        demo.close();
      }
    });
    it('a Clock counts its signals until RD reads them, and RD starts it again from 0', async () => {
      const source = 'C START 0\n RD CLK\n STA FIRST\n RD CLK\n STA SECOND\n HALT\nCLK BYTE X\'20\'\nFIRST WORD 0\nSECOND WORD 0\n END C\n';
      const demo = await open(ctx, 'clock.asm', source);
      try {
        await demo.run('interrupt 20 3');
        await demo.run('interrupt 20');
        const events = await demo.run('step 2');
        const a = events.filter((event) => event.type === 'RegisterWrite' && event.name === 'A').map((event) => event.value[2]);
        assert.deepEqual(a, [4], 'the first RD reads the 4 signals');
        const more = await demo.run('step 2');
        assert.deepEqual(more.filter((event) => event.type === 'RegisterWrite' && event.name === 'A').map((event) => event.value[2]), [0]);
      } finally {
        demo.close();
      }
    });
  });
}
