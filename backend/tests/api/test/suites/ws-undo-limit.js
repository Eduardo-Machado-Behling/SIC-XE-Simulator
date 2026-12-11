// SICXE_UNDO_LIMIT: how many completed instructions Step Back can undo, read once at server start.
// The `undolimit` command answers the value in force. Each block starts its own server.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { createClient } from '../support/http.js';
import { sessionWithProject } from '../support/fixtures.js';
import { startServer } from '../support/server.js';
import { openSimulator } from './ws-macros.js';

const COUNTER = 'PROG START 0\nLOOP ADD #1\n J LOOP\n END PROG\n';

function withServer(env) {
  const s = { api: null, server: null };
  before(async () => {
    s.server = await startServer({ env });
    s.api = createClient(s.server.baseUrl);
  });
  after(async () => {
    if (s.server) await s.server.stop();
  });
  return s;
}

async function openLoaded(s) {
  const { sessionId, projectId } = await sessionWithProject(s.api, {
    name: 'Undo limit',
    architecture: 'SIC-XE',
    files: { 'main.asm': COUNTER },
  });
  const client = await openSimulator(s.server.wsUrl);
  const project = await client.command(`load $${sessionId}/${projectId}`);
  assert.ok(project.result, `load $ failed: ${JSON.stringify(project.error)}`);
  const loaded = await client.command('load %main.asm');
  assert.ok(loaded.result, `load failed: ${JSON.stringify(loaded.error)}`);
  return client;
}

/** Steps back until the server refuses; returns how many step backs worked. */
async function stepBackAll(client) {
  let undone = 0;
  for (;;) {
    const response = await client.command('back');
    if (response.error) {
      assert.match(response.error.detail, /nothing to step back/);
      return undone;
    }
    undone += 1;
    assert.ok(undone <= 1000, 'the step backs never end');
  }
}

export default function wsUndoLimit() {
  describe('the undo limit', () => {
    const s = withServer({ SICXE_UNDO_LIMIT: '5' });

    it('answers the limit in force', async () => {
      const client = await openLoaded(s);
      try {
        const response = await client.command('undolimit');
        assert.deepEqual(response.result, { limit: 5 });
      } finally {
        client.close();
      }
    });

    it('lets 5 step backs through and refuses the 6th', async () => {
      const client = await openLoaded(s);
      try {
        await client.command('step 20');
        assert.equal(await stepBackAll(client), 5);
      } finally {
        client.close();
      }
    });

    it('keeps the limit across a reset: the program counts from there', async () => {
      const client = await openLoaded(s);
      try {
        await client.command('step 3');
        await client.command('reset');
        assert.equal(await stepBackAll(client), 0, 'nothing to undo before the first instruction');
        await client.command('step 8');
        assert.equal(await stepBackAll(client), 5);
      } finally {
        client.close();
      }
    });
  });

  describe('SICXE_UNDO_LIMIT=0', () => {
    const s = withServer({ SICXE_UNDO_LIMIT: '0' });

    it('turns Step Back off', async () => {
      const client = await openLoaded(s);
      try {
        assert.deepEqual((await client.command('undolimit')).result, { limit: 0 });
        await client.command('step 10');
        assert.equal(await stepBackAll(client), 0);
      } finally {
        client.close();
      }
    });
  });

  describe('SICXE_UNDO_LIMIT that is not a whole number', () => {
    const s = withServer({ SICXE_UNDO_LIMIT: 'lots' });

    it('warns and uses 100', async () => {
      const client = await openLoaded(s);
      try {
        assert.deepEqual((await client.command('undolimit')).result, { limit: 100 });
        await client.command('step 150');
        assert.equal(await stepBackAll(client), 100);
        assert.match(s.server.output(), /SICXE_UNDO_LIMIT must be a whole number/);
      } finally {
        client.close();
      }
    });
  });

  describe('without SICXE_UNDO_LIMIT', () => {
    const s = withServer({ SICXE_UNDO_LIMIT: '' });

    it('keeps the last 100 instructions', async () => {
      const client = await openLoaded(s);
      try {
        assert.deepEqual((await client.command('undolimit')).result, { limit: 100 });
      } finally {
        client.close();
      }
    });
  });
}
