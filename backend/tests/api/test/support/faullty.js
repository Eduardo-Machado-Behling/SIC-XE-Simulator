// A driver for FAuLLty on the real backend: load the linked files, attach the Controller (latch,
// device 10) and the Clock (device 20), run frames the way the page does (one `interrupt 20`, then
// step until the CPU idles), press buttons, and read memory through the MemoryWrite events.

import assert from 'node:assert/strict';

import { FAULLTY_BOARD } from '../../../../../frontend/src/lib/simulator/faullty/faulltyBoard.ts';
import { FAULLTY_GFX } from '../../../../../frontend/src/lib/simulator/faullty/faulltyGfx.ts';
import { FAULLTY_INPUT } from '../../../../../frontend/src/lib/simulator/faullty/faulltyInput.ts';
import { FAULLTY_MAIN } from '../../../../../frontend/src/lib/simulator/faullty/faulltyMain.ts';
import { FAULLTY_PIECES } from '../../../../../frontend/src/lib/simulator/faullty/faulltyPieces.ts';
import { FAULLTY_RENDER } from '../../../../../frontend/src/lib/simulator/faullty/faulltyRender.ts';
import { FAULLTY_RNG } from '../../../../../frontend/src/lib/simulator/faullty/faulltyRng.ts';
import { sessionWithProject } from './fixtures.js';
import { openSimulator } from '../suites/ws-macros.js';

/** The project files of FAuLLty, and the order they are linked in (the ENTRY file first). */
export const FAULLTY_FILES = {
  'faullty/main.asm': FAULLTY_MAIN,
  'faullty/board.asm': FAULLTY_BOARD,
  'faullty/gfx.asm': FAULLTY_GFX,
  'faullty/input.asm': FAULLTY_INPUT,
  'faullty/pieces.asm': FAULLTY_PIECES,
  'faullty/render.asm': FAULLTY_RENDER,
  'faullty/rng.asm': FAULLTY_RNG,
};
// The page links the ENTRY file first and the others by name: the same order here.
export const FAULLTY_ORDER = Object.keys(FAULLTY_FILES);

export const BUTTON = { A: 0x01, B: 0x02, SELECT: 0x04, START: 0x08, UP: 0x10, DOWN: 0x20, LEFT: 0x40, RIGHT: 0x80 };

/**
 * `files` maps a project path to its source; `order` lists the paths to link (the ENTRY file first).
 * Returns a game driver; the caller closes it.
 */
export async function openGame(ctx, files, order) {
  const { sessionId, projectId } = await sessionWithProject(ctx.api, { name: 'FAuLLty', architecture: 'SIC-XE', files });
  const client = await openSimulator(ctx.server.wsUrl);
  const project = await client.command(`load $${sessionId}/${projectId}`);
  assert.ok(project.result, `load $ failed: ${JSON.stringify(project.error)}`);

  const memory = new Map();
  const apply = (events) => {
    for (const event of events) {
      if (event.type === 'MemoryCleared') memory.clear();
      else if (event.type === 'MemoryWrite') event.value.forEach((byte, i) => memory.set(event.address + i, byte));
    }
  };

  const loaded = await client.command(`load ${order.map((path) => `%${path}`).join(' ')}`);
  assert.ok(loaded.result, `load failed: ${loaded.error?.detail}`);
  apply(loaded.result.events);
  const assembled = loaded.result.events.find((event) => event.type === 'ProgramAssembled');
  const symbols = new Map(assembled.details.symbols.map((symbol) => [symbol.name, symbol.value]));
  const literals = assembled.details.literals ?? [];

  async function command(text) {
    const response = await client.command(text);
    assert.ok(response.result, `${text}: ${response.error?.detail ?? JSON.stringify(response)}`);
    return response.result;
  }

  const game = {
    client,
    symbols,
    literals,
    memory,
    instructions: [],           // instructions executed by each frame()
    address(name) {
      assert.ok(symbols.has(name), `symbol ${name}`);
      return symbols.get(name);
    },
    byte(name, offset = 0) {
      return memory.get(game.address(name) + offset) ?? 0;
    },
    bytes(name, count, offset = 0) {
      return Array.from({ length: count }, (_, i) => game.byte(name, offset + i));
    },
    word(name, offset = 0) {
      return (game.byte(name, offset) << 16) | (game.byte(name, offset + 1) << 8) | game.byte(name, offset + 2);
    },
    at(address) {
      return memory.get(address) ?? 0;
    },
    /** Runs until the CPU idles (or halts); returns the instructions executed. Fails on an error. */
    async settle(limit = 200000) {
      let executed = 0;
      for (;;) {
        const events = await command('step 10000');
        apply(events);
        executed += events.filter((event) => event.type === 'InstructionExecuted').length;
        if (events.some((event) => event.type === 'CpuIdle')) return executed;
        if (events.some((event) => event.type === 'ProgramHalted')) throw new Error('the program halted');
        if (events.length === 0) return executed;
        if (executed > limit) throw new Error(`no idle after ${executed} instructions`);
      }
    },
    /** One frame: the Clock ticks, the program runs until it sleeps again. */
    async frame() {
      const tick = await command('interrupt 20');
      apply(tick.events);
      const executed = await game.settle();
      game.instructions.push(executed);
      return executed;
    },
    async frames(count) {
      for (let i = 0; i < count; i += 1) await game.frame();
    },
    /** Sets the buttons held now and signals the Controller (the page does this on every key event). */
    async buttons(bits) {
      await command(`device set 10 ${bits.toString(16).padStart(2, '0')}`);
      const signal = await command('interrupt 10');
      apply(signal.events);
    },
    /** Presses `bits` for one frame, then releases them (the release is seen the frame after). */
    async tap(bits) {
      await game.buttons(bits);
      await game.frame();
      await game.buttons(0);
      await game.frame();
    },
    /** The word as a signed number. */
    signed(name) {
      const value = game.word(name);
      return value >= 0x800000 ? value - 0x1000000 : value;
    },
    /** Sets a word of the program (a poke, so Step Back would treat it as the new start). */
    async set(name, value) {
      await game.poke(game.address(name), [(value >> 16) & 255, (value >> 8) & 255, value & 255]);
    },
    /** The board cell (0 empty, 1-4 a block) at a row and column. */
    cell(row, column) {
      return game.at(game.address('BOARD') + 4 + row * 32 + column);
    },
    async setCell(row, column, code) {
      await game.poke(game.address('BOARD') + 4 + row * 32 + column, [code]);
    },
    /** The tile map's row as text (a blank for a tile that is 0). */
    tiles(row, column, length) {
      return Array.from({ length }, (_, i) => game.at(0x80000 + row * 32 + column + i));
    },
    async poke(address, bytes) {
      apply(await command(`poke ${address.toString(16)} ${bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('')}`));
    },
    close() {
      client.close();
    },
  };

  await command('device attach 10 latch');
  await command('device attach 20 clock');
  game.initialIdle = await game.settle();   // the program prepares itself and sleeps
  return game;
}

export const mean = (values) => values.reduce((sum, value) => sum + value, 0) / Math.max(values.length, 1);
