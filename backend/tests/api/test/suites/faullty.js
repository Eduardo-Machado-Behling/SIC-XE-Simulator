// FAuLLty, the showcase game, on the real backend: linked from several files, driven by the Clock
// (device 20) and the Controller (device 10) through interrupts, drawn into the PPU's memory.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { BUTTON, FAULLTY_FILES, FAULLTY_ORDER, openGame } from '../support/faullty.js';

const TILEMAP = 0x80000;
const text = (game, row, column, length) =>
  String.fromCharCode(...Array.from({ length }, (_, i) => game.at(TILEMAP + row * 32 + column + i) || 32));

const STATE = { TITLE: 0, PLAYING: 1, PAUSED: 2, CLEARING: 3, OVER: 4 };

/** Opens the game, waits `title` frames on the title screen, presses Start and lets the first piece appear. */
async function begin(ctx, title = 4) {
  const game = await openGame(ctx, FAULLTY_FILES, FAULLTY_ORDER);
  await game.frames(title);
  await game.tap(BUTTON.START);
  await game.frames(4);
  assert.equal(game.word('STATE'), STATE.PLAYING, 'Start begins the game');
  return game;
}

/** The (column, row) of every block-tile drawn on the board area of the tile map. */
function pieceTiles(game) {
  const found = [];
  for (let row = 5; row < 25; row += 1) {
    game.tiles(row, 11, 10).forEach((tile, i) => tile === 1 && found.push([i, row - 5]));
  }
  return found;
}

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
    it('Start begins a game seeded by the frame counter: the same title wait gives the same first piece', async () => {
      const first = [];
      for (const title of [4, 4, 5, 6, 7]) {
        const game = await begin(ctx, title);
        try {
          first.push([game.word('PID'), game.word('NEXTP'), game.word('PX'), game.word('PY'), game.word('ROT')]);
        } finally {
          game.close();
        }
      }
      assert.deepEqual(first[0], first[1], 'the same seed, the same pieces');
      assert.equal(first[0][2], 3, 'a piece appears at column 3');
      assert.equal(first[0][3], 0, 'at the top');
      assert.ok(new Set(first.map(([piece]) => piece)).size > 1, 'another seed, another piece');
      assert.ok(first.every(([piece, next]) => piece >= 1 && piece <= 7 && next >= 1 && next <= 7));
    });

    it('moves a column a press, repeating after 16 frames and then every 6', async () => {
      const game = await begin(ctx);
      try {
        await game.set('PID', 1);
        await game.set('PX', 4);
        const columns = [];
        await game.buttons(BUTTON.LEFT);
        for (let frame = 1; frame <= 30; frame += 1) {
          await game.frame();
          columns.push(game.signed('PX'));
        }
        const moves = columns.map((column, i) => (column !== (i ? columns[i - 1] : 4) ? i + 1 : 0)).filter(Boolean);
        assert.deepEqual(moves.slice(0, 3), [1, 17, 23], 'the first press, then 16 frames later, then every 6');
        assert.deepEqual(columns.slice(0, 3), [3, 3, 3]);
        await game.buttons(0);
        await game.frames(2);
        const settled = game.signed('PX');
        await game.frames(10);
        assert.equal(game.signed('PX'), settled, 'released: no more moves');
        await game.tap(BUTTON.RIGHT);
        assert.equal(game.signed('PX'), settled + 1, 'one press, one column');
      } finally {
        game.close();
      }
    });

    it('shows the piece in the tile map and moves it', async () => {
      const game = await begin(ctx);
      try {
        await game.set('PID', 2); // O: a 2 x 2 square
        await game.set('PX', 3);
        await game.tap(BUTTON.RIGHT);
        const tiles = pieceTiles(game);
        assert.equal(tiles.length, 4, 'four block tiles');
        const before = tiles.map(([column]) => column);
        await game.tap(BUTTON.RIGHT);
        await game.tap(BUTTON.RIGHT);
        const after = pieceTiles(game).map(([column]) => column);
        assert.deepEqual([...after].sort(), before.map((column) => column + 2).sort(), 'two columns to the right');
        assert.equal(pieceTiles(game).length, 4, 'the old tiles are erased');
      } finally {
        game.close();
      }
    });

    it('rotates with A (clockwise) and B (counter-clockwise)', async () => {
      const game = await begin(ctx);
      try {
        await game.set('PID', 3);
        await game.set('PX', 3);
        await game.set('ROT', 0);
        await game.tap(BUTTON.A);
        assert.equal(game.word('ROT'), 1);
        await game.tap(BUTTON.A);
        assert.equal(game.word('ROT'), 2);
        await game.tap(BUTTON.B);
        assert.equal(game.word('ROT'), 1);
        await game.tap(BUTTON.B);
        await game.tap(BUTTON.B);
        assert.equal(game.word('ROT'), 3, 'counter-clockwise from 0 wraps to 3');
        assert.equal(pieceTiles(game).length, 4);
      } finally {
        game.close();
      }
    });

    it('kicks a rotation one column away from a wall, and refuses it when both kicks are blocked', async () => {
      const game = await begin(ctx);
      try {
        // the upright I (rotation 1) is the last column of its 4 x 4 box: with the box at -1 it stands in column 2
        // and cannot lie down there (it would reach column -1)
        await game.set('PID', 1);
        await game.set('ROT', 1);
        await game.set('PX', 0xffffff); // -1: the upright I is in column 1
        await game.tap(BUTTON.A);
        assert.equal(game.word('ROT'), 2, 'the turn went through');
        assert.equal(game.signed('PX'), 0, 'kicked one column to the right');

        await game.set('ROT', 3); // upright in the box's first column: box at 7 is column 7
        await game.set('PX', 7); // lying down would reach column 10, the wall
        await game.tap(BUTTON.A);
        assert.equal(game.word('ROT'), 0);
        assert.equal(game.signed('PX'), 6, 'kicked one column to the left');

        // counter-clockwise too, at the left wall
        await game.set('ROT', 1);
        await game.set('PX', 0xffffff);
        await game.tap(BUTTON.B);
        assert.equal(game.word('ROT'), 0);
        assert.equal(game.signed('PX'), 0);

        // a block in the way of the turn and of both kicks: refused
        await game.set('ROT', 1);
        await game.set('PX', 3);
        await game.set('PY', 0);
        await game.setCell(3, 4, 1); // lying down (row 3), in place and kicked either way, covers column 4
        await game.tap(BUTTON.A);
        assert.equal(game.word('ROT'), 1, 'refused');
        assert.equal(game.signed('PX'), 3);
      } finally {
        game.close();
      }
    });

    it('ignores moves into the wall and into blocks', async () => {
      const game = await begin(ctx);
      try {
        await game.set('PID', 2);
        await game.set('PX', 7); // the O's cells are its box's columns 1-2: columns 8 and 9
        await game.tap(BUTTON.RIGHT);
        assert.equal(game.signed('PX'), 7, 'the wall stops it');
        await game.set('PX', 3);
        await game.setCell(0, 3, 2);
        await game.setCell(1, 3, 2); // the O's left column after one step left
        await game.tap(BUTTON.LEFT);
        assert.equal(game.signed('PX'), 3, 'a block stops it');
      } finally {
        game.close();
      }
    });
  });
}
