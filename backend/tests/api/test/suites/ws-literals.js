// Literals and LTORG on the simulator WebSocket: the ProgramAssembled event carries the
// literal table (LITTAB) in loaded addresses, and the hidden names of literals stay out of
// the symbol table.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { sessionWithProject } from '../support/fixtures.js';
import { openSimulator } from './ws-macros.js';

// LDA at 0, the first pool right after LTORG at 3 (=C'EOF'), LDA at 6, the final pool at 9.
const PROGRAM = [
  'P       START 0',
  "        LDA =C'EOF'",
  '        LTORG',
  "        LDA =X'05'",
  '        END P',
  '',
].join('\n');

async function assembled(ctx, command) {
  const { sessionId, projectId } = await sessionWithProject(ctx.api, {
    name: 'Literals',
    architecture: 'SIC-XE',
    files: { 'lit.asm': PROGRAM },
  });
  const client = await openSimulator(ctx.server.wsUrl);
  try {
    const project = await client.command(`load $${sessionId}/${projectId}`);
    assert.ok(project.result, `load $ failed: ${JSON.stringify(project.error)}`);
    const response = await client.command(command);
    assert.ok(response.result, `load failed: ${JSON.stringify(response.error)}`);
    const event = response.result.events.find((e) => e.type === 'ProgramAssembled');
    assert.ok(event, 'one ProgramAssembled event');
    return event.details;
  } finally {
    client.close();
  }
}

export default function wsLiterals(ctx) {
  describe('literals on the simulator WebSocket', () => {
    it('reports the literal table with each pool entry, and no hidden names in the symbols', async () => {
      const details = await assembled(ctx, 'load %lit.asm');
      assert.deepEqual(details.literals, [
        { name: "=C'EOF'", value: '454F46', length: 3, address: 3, section: 'P', file: 'lit.asm' },
        { name: "=X'05'", value: '05', length: 1, address: 9, section: 'P', file: 'lit.asm' },
      ]);
      assert.ok(details.symbols.every((symbol) => !symbol.name.startsWith('=')), 'no literal in the symbols');
    });

    it('reports the literal addresses as loaded addresses', async () => {
      const details = await assembled(ctx, 'load @1000 %lit.asm');
      assert.deepEqual(details.literals.map((literal) => literal.address), [0x1003, 0x1009]);
    });
  });
}
