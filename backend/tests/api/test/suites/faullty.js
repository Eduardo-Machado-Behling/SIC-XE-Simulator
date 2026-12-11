// FAuLLty, the showcase game, on the real backend: linked from several files, driven by the Clock
// (device 20) and the Controller (device 10) through interrupts, drawn into the PPU's memory.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { BUTTON, FAULLTY_FILES, FAULLTY_ORDER, mean, openGame } from '../support/faullty.js';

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

/** Fills the `count` bottom rows of the board but the last column, then drops an upright I into the gap. */
async function dropIntoGap(game, count) {
  for (let row = 0; row < 20; row += 1) await game.poke(game.address('BOARD') + 4 + row * 32, new Array(10).fill(0));
  for (let row = 20 - count; row < 20; row += 1) {
    for (let column = 0; column < 9; column += 1) await game.setCell(row, column, 1);
  }
  await game.set('PID', 1);
  await game.set('ROT', 3); // upright in the first column of its box
  await game.set('PX', 9);
  await game.set('PY', 0);
  await game.tap(BUTTON.UP);
}

/** Runs frames until the game is playing again after a clear (at most 60). */
async function untilPlaying(game, state = STATE.PLAYING) {
  for (let i = 0; i < 60 && game.word('STATE') !== state; i += 1) await game.frame();
  assert.equal(game.word('STATE'), state);
  await game.frames(2);
}

const column = (game, index) => Array.from({ length: 20 }, (_, row) => game.cell(row, index));
const rowsOf = (game, ...rows) => rows.map((row) => Array.from({ length: 10 }, (_, c) => game.cell(row, c)).join(''));
const EMPTY_ROW = '0000000000';

/** A fixed 600-frame game: Start, then a repeating script of moves, turns and drops. */
async function playScript(ctx) {
  const game = await openGame(ctx, FAULLTY_FILES, FAULLTY_ORDER);
  try {
    const script = [BUTTON.LEFT, BUTTON.A, BUTTON.LEFT, BUTTON.UP, BUTTON.RIGHT, BUTTON.B, BUTTON.RIGHT, BUTTON.RIGHT,
      BUTTON.DOWN, BUTTON.A, BUTTON.UP, BUTTON.LEFT, BUTTON.LEFT, BUTTON.LEFT, BUTTON.B, BUTTON.UP];
    await game.frames(7);
    await game.tap(BUTTON.START);
    let best = 0;
    let games = 1;
    for (let i = 0; game.word('FRAMES') < 600; i += 1) {
      const button = script[i % script.length];
      if (button === BUTTON.DOWN) {
        await game.buttons(button);
        await game.frames(4);
        await game.buttons(0);
        await game.frame();
      } else {
        await game.tap(button);
      }
      best = Math.max(best, game.word('SCORE'));
      if (game.word('STATE') === STATE.OVER) await game.tap(BUTTON.START); // back to the title ...
      if (game.word('STATE') === STATE.TITLE) { await game.tap(BUTTON.START); games += 1; } // ... and into a new game
    }
    let checksum = 0;
    for (let row = 0; row < 20; row += 1) for (let c = 0; c < 10; c += 1) checksum = (checksum * 31 + game.cell(row, c) + row) % 1000003;
    return {
      result: { state: game.word('STATE'), score: game.word('SCORE'), lines: game.word('LINES'), level: game.word('LEVEL'), frames: game.word('FRAMES'), best, games, pid: game.word('PID'), checksum },
      worst: Math.max(...game.instructions),
      mean: mean(game.instructions),
    };
  } finally {
    game.close();
  }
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
    it('gravity keeps time when Clock ticks arrive together: 48 ticks in one signal drop the piece a row', async () => {
      const game = await begin(ctx);
      try {
        const y = game.word('PY');
        const tick = await game.client.command('interrupt 20 48');   // a page that fell behind sends the count
        assert.ok(tick.result, JSON.stringify(tick.error));
        await game.settle();
        assert.equal(game.word('PY'), y + 1, 'one row for 48 frames of time, in one frame run');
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

    it('falls a row every 48 frames at level 0', async () => {
      const game = await begin(ctx);
      try {
        const falls = [];
        let last = game.word('PY');
        for (let i = 0; i < 110; i += 1) {
          await game.frame();
          if (game.word('PY') !== last) falls.push(game.word('FRAMES'));
          last = game.word('PY');
        }
        assert.equal(falls.length, 2);
        assert.equal(falls[1] - falls[0], 48);
        assert.equal(game.word('GLIM'), 48);
      } finally {
        game.close();
      }
    });

    it('scores a point a row for a soft drop and two for a hard drop', async () => {
      const game = await begin(ctx);
      try {
        await game.set('PID', 2);
        await game.set('PX', 3);
        const top = game.word('PY');
        await game.buttons(BUTTON.DOWN);
        await game.frames(5);
        await game.buttons(0);
        await game.frames(2);
        assert.equal(game.word('PY') - top, 5, 'one row a frame while Down is held');
        assert.equal(game.word('SCORE'), 5, 'one point a row');
        await game.tap(BUTTON.UP);
        assert.equal(game.word('SCORE'), 5 + 2 * (18 - 5), 'two points a row of a hard drop (an O ends on rows 18-19)');
        assert.equal(game.cell(19, 4) > 0 && game.cell(18, 5) > 0, true, 'the piece is part of the board');
        await untilPlaying(game);
        assert.equal(game.word('PY'), 0, 'the next piece is at the top');
      } finally {
        game.close();
      }
    });

    for (const [count, points] of [[1, 50], [2, 200], [3, 450], [4, 800]]) {
      it(`clears ${count} row${count > 1 ? 's' : ''} for ${points} points, with the rows above falling`, async () => {
        const game = await begin(ctx);
        try {
          await dropIntoGap(game, count);
          assert.equal(game.word('STATE'), STATE.CLEARING, 'the full rows blink first');
          await untilPlaying(game);
          assert.equal(game.word('SCORE'), 32 + points, 'the drop of the I (16 rows) and the clear');
          assert.equal(game.word('LINES'), count);
          assert.equal(game.word('LEVEL'), 0);
          // the I filled the last column of rows 16-19: what was above the cleared rows falls by `count`
          assert.deepEqual(column(game, 9).map((code) => (code > 0 ? 1 : 0)).join(''), '0'.repeat(16 + count) + '1'.repeat(4 - count));
          assert.equal(rowsOf(game, 0, 5, 12, 19).slice(0, 3).every((row) => row === EMPTY_ROW), true);
          assert.ok(game.instructions.every((executed) => executed < 4000), `worst frame ${Math.max(...game.instructions)} < 4000`);
        } finally {
          game.close();
        }
      });
    }

    it('clears full rows anywhere: separated rows, and rows at the top', async () => {
      const game = await begin(ctx);
      try {
        // three full rows with gaps between them; the O lands on the first and fills nothing more
        for (const row of [6, 8, 9]) for (let c = 0; c < 10; c++) await game.setCell(row, c, 3);
        await game.setCell(7, 0, 2);
        await game.set('PID', 2);
        await game.set('PX', 3);
        await game.set('PY', 0);
        await game.tap(BUTTON.UP);
        await untilPlaying(game);
        assert.equal(game.word('LINES'), 3);
        assert.equal(game.word('SCORE'), 8 + 450, 'four rows of hard drop and three lines');
        assert.deepEqual(rowsOf(game, 6, 10, 11), [EMPTY_ROW, EMPTY_ROW, EMPTY_ROW]);
        assert.equal(game.cell(9, 0), 2, 'the lone block fell two rows');
        assert.equal(game.cell(7, 4) > 0 && game.cell(8, 5) > 0, true, 'the O fell three rows');
        assert.equal(game.cell(6, 4) + game.cell(5, 5), 0);
      } finally {
        game.close();
      }

      const top = await begin(ctx);
      try {
        // two full rows at the very top, made by the piece that cannot fall
        for (const row of [0, 1]) for (let c = 0; c < 10; c++) if (c !== 4 && c !== 5) await top.setCell(row, c, 1);
        await top.setCell(2, 4, 3);
        await top.setCell(2, 5, 3);
        await top.set('PID', 2);
        await top.set('PX', 3);
        await top.set('PY', 0);
        await top.tap(BUTTON.UP);
        await untilPlaying(top);
        assert.equal(top.word('LINES'), 2);
        assert.equal(top.word('SCORE'), 200);
        assert.deepEqual(rowsOf(top, 0, 1, 2), [EMPTY_ROW, EMPTY_ROW, '0000330000']);
      } finally {
        top.close();
      }
    });

    it('goes up a level every 10 lines and falls faster', async () => {
      const game = await begin(ctx);
      try {
        await game.set('LINES', 9);
        await dropIntoGap(game, 1);
        await untilPlaying(game);
        assert.equal(game.word('LINES'), 10);
        assert.equal(game.word('LEVEL'), 1);
        assert.equal(game.word('GLIM'), 44, '48 - 4 per level');
        assert.equal(game.word('SCORE'), 32 + 50, 'the clear counted at the old level');
        await game.set('LINES', 19);
        await dropIntoGap(game, 1);
        await untilPlaying(game);
        assert.equal(game.word('LEVEL'), 2);
        assert.equal(game.word('SCORE'), 32 + 50 + 32 + 100, 'a clear at level 1 is worth double');
        await game.set('LINES', 159);
        await game.set('LEVEL', 15);
        await dropIntoGap(game, 1);
        await untilPlaying(game);
        assert.equal(game.word('LEVEL'), 15, 'the level stops at 15');
        assert.equal(game.word('GLIM'), 4, 'a row every 4 frames at the most');
      } finally {
        game.close();
      }
    });

    it('pauses with Start: nothing moves and only Start answers', async () => {
      const game = await begin(ctx);
      try {
        await game.set('PID', 3);
        await game.set('PX', 3);
        await game.tap(BUTTON.START);
        assert.equal(game.word('STATE'), STATE.PAUSED);
        const piece = [game.word('PX'), game.word('PY'), game.word('ROT'), game.word('GRAVC')];
        const score = game.word('SCORE');
        for (const bits of [BUTTON.LEFT, BUTTON.RIGHT, BUTTON.A, BUTTON.B, BUTTON.UP]) await game.tap(bits);
        await game.buttons(BUTTON.DOWN);
        await game.frames(60);
        await game.buttons(0);
        await game.frames(2);
        assert.deepEqual([game.word('PX'), game.word('PY'), game.word('ROT'), game.word('GRAVC')], piece, 'frozen: gravity and input');
        assert.equal(game.word('SCORE'), score);
        assert.equal(text(game, 21, 23, 6), 'PAUSED');
        await game.tap(BUTTON.START);
        assert.equal(game.word('STATE'), STATE.PLAYING);
        assert.notEqual(text(game, 21, 23, 6), 'PAUSED');
        await game.tap(BUTTON.RIGHT);
        assert.equal(game.word('PX'), piece[0] + 1, 'moves again');
      } finally {
        game.close();
      }
    });

    it('ends when a new piece lands on blocks, and Start returns to the title and starts a new game', async () => {
      const game = await begin(ctx);
      try {
        for (let c = 0; c < 9; c++) await game.setCell(1, c, 1); // no full row, but the spawn box is blocked
        await game.set('PID', 2);
        await game.set('PX', 3);
        await game.tap(BUTTON.UP);
        await game.frames(4);
        assert.equal(game.word('STATE'), STATE.OVER);
        assert.equal(text(game, 21, 23, 9), 'GAME OVER');
        await game.tap(BUTTON.LEFT);
        assert.equal(game.word('STATE'), STATE.OVER, 'only Start answers');
        await game.tap(BUTTON.START);
        await game.frames(4);
        assert.equal(game.word('STATE'), STATE.TITLE);
        assert.equal(text(game, 27, 10, 11), 'PRESS START');
        assert.equal(game.cell(1, 0), 0, 'the board is empty again');
        await game.tap(BUTTON.START);
        await game.frames(4);
        assert.equal(game.word('STATE'), STATE.PLAYING);
        assert.equal(game.word('SCORE'), 0);
        assert.equal(game.word('LINES'), 0);
      } finally {
        game.close();
      }
    });

    it('plays the same 600 frames the same way twice, within the frame budget', async (t) => {
      const first = await playScript(ctx);
      const second = await playScript(ctx);
      assert.deepEqual(first.result, second.result, 'same inputs, same game');
      assert.ok(first.result.best > 0, 'the script scores');
      assert.ok(first.worst < 4000, `worst frame ${first.worst} instructions`);
      t.diagnostic(`600 frames: worst ${first.worst} instructions, mean ${first.mean.toFixed(1)}; ${JSON.stringify(first.result)}`);
    });
  });
}
