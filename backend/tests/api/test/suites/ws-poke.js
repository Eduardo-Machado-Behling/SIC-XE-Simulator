// `poke <hex address> <hex bytes>` on the simulator WebSocket: writes bytes into memory with
// MemoryWrite events (the PPU's data presets are loaded this way).

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { sessionWithProject } from '../support/fixtures.js';
import { openSimulator } from './ws-macros.js';

const USAGE = 'poke takes an address and an even number of hex digits';
const PAST_END = 'poke goes past the end of memory';

async function openLoaded(ctx) {
  const { sessionId, projectId } = await sessionWithProject(ctx.api, {
    name: 'Poke',
    architecture: 'SIC-XE',
    files: { 'main.asm': 'P START 0\n HALT\n END P\n' },
  });
  const client = await openSimulator(ctx.server.wsUrl);
  const project = await client.command(`load $${sessionId}/${projectId}`);
  assert.ok(project.result, `load $ failed: ${JSON.stringify(project.error)}`);
  const loaded = await client.command('load %main.asm');
  assert.ok(loaded.result, `load failed: ${JSON.stringify(loaded.error)}`);
  return client;
}

export default function wsPoke(ctx) {
  describe('poke over the simulator WebSocket', () => {
    it('writes the bytes and answers with the MemoryWrite events', async () => {
      const client = await openLoaded(ctx);
      try {
        const response = await client.command('poke 82000 01ff7A');
        assert.ok(Array.isArray(response.result), JSON.stringify(response));
        const writes = response.result.filter((event) => event.type === 'MemoryWrite');
        assert.equal(writes.length, 1);
        assert.equal(writes[0].address, 0x82000);
        assert.deepEqual(writes[0].value, [0x01, 0xff, 0x7a]);
        const edge = await client.command('poke FFFFE abcd');
        assert.ok(Array.isArray(edge.result), 'the last two bytes of memory are in range');
      } finally {
        client.close();
      }
    });

    it('reports a write past the end of memory', async () => {
      const client = await openLoaded(ctx);
      try {
        assert.equal((await client.command('poke FFFFF 0102')).error?.detail, PAST_END);
        assert.equal((await client.command('poke 100000 01')).error?.detail, PAST_END);
      } finally {
        client.close();
      }
    });

    it('reports anything malformed with the usage message', async () => {
      const client = await openLoaded(ctx);
      try {
        const tooLong = 'poke 0 ' + '00'.repeat(8193);
        for (const bad of ['poke', 'poke 82000', 'poke 82000 0', 'poke 82000 0G', 'poke xyz 01', 'poke 1234567 01',
          'poke 82000 01 02', tooLong]) {
          assert.equal((await client.command(bad)).error?.detail, USAGE, bad.slice(0, 40));
        }
        const big = await client.command('poke 80000 ' + '00'.repeat(8192));
        assert.ok(Array.isArray(big.result), 'exactly 8192 bytes is allowed');
      } finally {
        client.close();
      }
    });
    it('moves the Step Back floor past the write: nothing before a poke can be undone into old memory', async () => {
      const client = await openLoaded(ctx);
      try {
        const step = await client.command('step');
        assert.ok(Array.isArray(step.result), JSON.stringify(step));
        await client.command('poke 82000 01');
        const back = await client.command('back');
        assert.match(back.error?.detail ?? '', /nothing to step back/);
        const after = await client.command('reset');
        assert.ok(after.result, 'reset still works');
      } finally {
        client.close();
      }
    });
  });
}
