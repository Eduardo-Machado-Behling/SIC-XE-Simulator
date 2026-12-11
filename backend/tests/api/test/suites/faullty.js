// FAuLLty, the showcase game, on the real backend: linked from several files, driven by the Clock
// (device 20) and the Controller (device 10) through interrupts, drawn into the PPU's memory.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { FAULLTY_FILES, FAULLTY_ORDER, openGame } from '../support/faullty.js';

const TILEMAP = 0x80000;
const text = (game, row, column, length) =>
  String.fromCharCode(...Array.from({ length }, (_, i) => game.at(TILEMAP + row * 32 + column + i) || 32));

export default function faullty(ctx) {
  describe('FAuLLty', () => {
    it('starts: the frame loop counts the Clock, the PPU is on and the title screen is drawn', async () => {
      const game = await openGame(ctx, FAULLTY_FILES, FAULLTY_ORDER);
      try {
        await game.frames(3);
        assert.equal(game.word('FRAMES'), 3, 'one frame per Clock signal');
        assert.equal(game.at(0x83000), 1, 'the background is on');
        const palette = Array.from({ length: 16 }, (_, i) => game.at(0x81000 + i));
        assert.ok(palette.some((colour) => colour !== 0), 'the palettes are loaded');
        assert.equal(text(game, 1, 12, 7), 'FAuLLty');
        assert.equal(text(game, 27, 10, 11), 'PRESS START');
        for (const [row, column] of [[4, 10], [4, 21], [25, 10], [25, 21], [5, 10], [24, 21]]) {
          assert.equal(game.at(TILEMAP + row * 32 + column), 2, `frame tile at ${row},${column}`);
        }
        assert.ok(game.instructions.every((count) => count > 0 && count < 100), 'an idle frame is cheap');
      } finally {
        game.close();
      }
    });
  });
}
