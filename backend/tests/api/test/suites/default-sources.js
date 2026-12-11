// The files a new project gets in the frontend, read from the frontend sources
// themselves: main.asm (the syntax tour) and macro.asm (the macro tour). Both
// load through the simulator WebSocket. macro.asm also runs to HALT with the
// values its comments state, and the language server has nothing to report
// in it.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { DEFAULT_MACRO_SOURCE } from '../../../../../frontend/src/lib/simulator/defaultMacroSource.ts';
import { DEFAULT_INTERRUPTS_SOURCE } from '../../../../../frontend/src/lib/simulator/defaultInterruptsSource.ts';
import { DEFAULT_MAIN_SOURCE } from '../../../../../frontend/src/lib/simulator/defaultMainSource.ts';
import {
  DEFAULT_LINKER_DADOS,
  DEFAULT_LINKER_MAXIMO,
  DEFAULT_LINKER_PROG,
} from '../../../../../frontend/src/lib/simulator/defaultLinkerSources.ts';
import { sessionWithProject } from '../support/fixtures.js';
import { connect } from './language-macros.js';
import { checkReport, macrosExpanded, openSimulator } from './ws-macros.js';

const FILES = {
  'main.asm': DEFAULT_MAIN_SOURCE,
  'macro.asm': DEFAULT_MACRO_SOURCE,
  'linker/prog.asm': DEFAULT_LINKER_PROG,
  'linker/maximo.asm': DEFAULT_LINKER_MAXIMO,
  'linker/dados.asm': DEFAULT_LINKER_DADOS,
};

/**
 * Loads a new SIC-XE project holding both default files, then `load %<file>`. Returns the
 * open connection and that response; the caller closes the connection.
 */
async function openDefaultProject(ctx, file, command = `load %${file}`) {
  const { sessionId, projectId } = await sessionWithProject(ctx.api, {
    name: 'Default project',
    architecture: 'SIC-XE',
    files: FILES,
  });
  const client = await openSimulator(ctx.server.wsUrl);
  try {
    const project = await client.command(`load $${sessionId}/${projectId}`);
    assert.ok(project.result, `load $ failed: ${JSON.stringify(project.error)}`);
    return { client, response: await client.command(command) };
  } catch (error) {
    client.close();
    throw error;
  }
}

function symbolTable(events) {
  const assembled = events.filter((event) => event.type === 'ProgramAssembled');
  assert.equal(assembled.length, 1, 'one ProgramAssembled event');
  return new Map(assembled[0].details.symbols.map((symbol) => [symbol.name, symbol.value]));
}

/**
 * Loads the linker tour with `command`, steps it to HALT and checks the values its header states.
 * Both link variants must give the same ones. Returns the ProgramLinked event.
 */
async function runLinkerTour(ctx, command) {
  const { client, response } = await openDefaultProject(ctx, 'linker', command);
  try {
    assert.ok(response.result, `the link failed: ${JSON.stringify(response.error)}`);
    const linked = response.result.events.find((event) => event.type === 'ProgramLinked');
    assert.ok(linked, 'one ProgramLinked event');
    assert.deepEqual(linked.details.estab.filter((row) => row.symbol === '').map((row) => row.section),
      ['PROG', 'DADOS', 'TABELA', 'MAXIMO'], 'the ENTRY file first, then the order given; dados.asm has two sections');

    const memory = new Map();
    const apply = (events) => events.filter((event) => event.type === 'MemoryWrite').forEach((event) => {
      event.value.forEach((byte, i) => memory.set(event.address + i, byte));
    });
    apply(response.result.events);
    const symbols = symbolTable(response.result.events);

    const executed = [];
    let steps = 0;
    while (!executed.includes('HALT') && steps < 50) {
      const step = await client.command('step');
      assert.ok(step.result, `step failed: ${JSON.stringify(step.error)}`);
      steps += 1;
      apply(step.result);
      step.result.filter((event) => event.type === 'InstructionExecuted')
        .forEach((event) => executed.push(event.instruction?.mnemonic));
    }
    // DOBRA, then MAXIMO in maximo.asm (JGT skips LDA M), then N * K into TRIPLO.
    assert.deepEqual(executed, ['LDA', 'ADD', 'STA', 'JSUB', 'LDA', 'COMP', 'JGT', 'STA', 'RSUB',
      'LDA', 'MUL', 'STA', 'HALT']);

    const word = (name) => {
      assert.ok(symbols.has(name), `symbol ${name} in the symbol table`);
      return [0, 1, 2].map((i) => memory.get(symbols.get(name) + i));
    };
    assert.deepEqual(word('N'), [0x00, 0x00, 0x0a], 'N = 10');
    assert.deepEqual(word('MAIOR'), [0x00, 0x00, 0x0a], 'MAIOR = 10');
    assert.deepEqual(word('TRIPLO'), [0x00, 0x00, 0x1e], 'TRIPLO = 30');
    assert.deepEqual(word('ENDMAIOR'), [0x00, 0x10, 0x20], 'ENDMAIOR = the loaded address of MAIOR, 0x001020');
    assert.deepEqual(word('DISTANC'), [0x00, 0x00, 0x06], 'DISTANC = MAIOR - N = 6, no relocation');
    return linked;
  } finally {
    client.close();
  }
}

export default function defaultSources(ctx) {
  describe('default project files of the frontend', () => {
    it('macro.asm expands, assembles and runs to HALT with N = 10, MAIOR = 10, TRIPLO = 30, NC = 10, VALN = 10', async () => {
      const { client, response } = await openDefaultProject(ctx, 'macro.asm');
      try {
        assert.ok(response.result, `load %macro.asm failed: ${JSON.stringify(response.error)}`);
        const details = macrosExpanded(response);
        checkReport(details);
        assert.equal(details.ok, true);
        assert.equal(details.hasMacros, true);
        assert.deepEqual(details.diagnostics, []);
        assert.deepEqual(details.expansions.map((x) => [x.serial, x.macro, x.parent]), [
          [1, 'DOBRA', null], [2, 'SOMA', 1], [3, 'MAXIMO', null], [4, 'ESCALA', null], [5, 'MULTK', null], [6, 'COPIA', null],
        ]);

        // Memory as the MemoryWrite events leave it: the loaded program, then each step.
        const memory = new Map();
        const apply = (events) => events.filter((event) => event.type === 'MemoryWrite').forEach((event) => {
          event.value.forEach((byte, i) => memory.set(event.address + i, byte));
        });
        apply(response.result.events);
        const symbols = symbolTable(response.result.events);

        const executed = [];
        let steps = 0;
        while (!executed.includes('HALT') && steps < 50) {
          const step = await client.command('step');
          assert.ok(step.result, `step failed: ${JSON.stringify(step.error)}`);
          steps += 1;
          apply(step.result);
          step.result.filter((event) => event.type === 'InstructionExecuted')
            .forEach((event) => executed.push(event.instruction?.mnemonic));
        }
        // DOBRA 3, MAXIMO 4 (JGT skips LDA M), MULTK 3, COPIA 3, then HALT: 14 steps.
        assert.deepEqual(executed, ['LDA', 'ADD', 'STA', 'LDA', 'COMP', 'JGT', 'STA', 'LDA', 'MUL', 'STA', 'LDA', 'STA', 'STA', 'HALT']);
        assert.equal(steps, 14);

        const word = (name) => {
          assert.ok(symbols.has(name), `symbol ${name} in the symbol table`);
          return [0, 1, 2].map((i) => memory.get(symbols.get(name) + i));
        };
        assert.deepEqual(word('N'), [0x00, 0x00, 0x0a], 'N = 0x00000A');
        assert.deepEqual(word('MAIOR'), [0x00, 0x00, 0x0a], 'MAIOR = 0x00000A');
        assert.deepEqual(word('TRIPLO'), [0x00, 0x00, 0x1e], 'TRIPLO = 0x00001E');
        assert.deepEqual(word('NC'), [0x00, 0x00, 0x0a], 'NC = 0x00000A');
        assert.deepEqual(word('VALN'), [0x00, 0x00, 0x0a], 'VALN = 0x00000A');
      } finally {
        client.close();
      }
    });

    it('macro.asm gets no diagnostics from the language server', async () => {
      const client = await connect(ctx.server.languageUrl);
      try {
        client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { capabilities: {} } });
        assert.equal((await client.receive()).id, 1);
        client.send({ jsonrpc: '2.0', method: 'initialized', params: {} });

        const uri = 'sicxe://api-test/macro.asm';
        client.send({
          jsonrpc: '2.0',
          method: 'textDocument/didOpen',
          params: { textDocument: { uri, languageId: 'sicxe', version: 1, text: DEFAULT_MACRO_SOURCE } },
        });
        const published = await client.receive();
        assert.equal(published.method, 'textDocument/publishDiagnostics');
        assert.equal(published.params.uri, uri);
        assert.deepEqual(published.params.diagnostics, []);
      } finally {
        client.close();
      }
    });

    it('the linker tour links at 1000 and runs to HALT with the values its header states', async () => {
      const linked = await runLinkerTour(ctx, 'load @1000 %linker/prog.asm %linker/dados.asm %linker/maximo.asm');
      assert.equal(linked.details.mode, 'linker');
      assert.ok(linked.details.out.text.split('\n').some((line) => line.startsWith('M')), 'the linker leaves M records');
      assert.ok(linked.details.trace.some((step) => step.pass === 'load'), 'the loader relocates');
    });

    it('the linker tour links as linker-relocator at 1000 and gives the same results', async () => {
      const linked = await runLinkerTour(ctx, 'load @1000 relocate %linker/prog.asm %linker/dados.asm %linker/maximo.asm');
      assert.equal(linked.details.mode, 'linker-relocator');
      const lines = linked.details.out.text.split('\n');
      assert.ok(!lines.some((line) => line.startsWith('M')), 'no M records');
      assert.ok(lines.find((line) => line.startsWith('H')).includes('001000'), 'H starts at 001000');
      assert.ok(!linked.details.trace.some((step) => step.pass === 'load'), 'the absolute loader moves nothing');
    });

    it('each linker tour file gets no diagnostic from the language server', async () => {
      const client = await connect(ctx.server.languageUrl);
      try {
        client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { capabilities: {} } });
        assert.equal((await client.receive()).id, 1);
        client.send({ jsonrpc: '2.0', method: 'initialized', params: {} });
        for (const [name, text] of [['prog', DEFAULT_LINKER_PROG], ['maximo', DEFAULT_LINKER_MAXIMO], ['dados', DEFAULT_LINKER_DADOS]]) {
          const uri = `sicxe://api-test/linker/${name}.asm`;
          client.send({ jsonrpc: '2.0', method: 'textDocument/didOpen',
            params: { textDocument: { uri, languageId: 'sicxe', version: 1, text } } });
          const published = await client.receive();
          assert.equal(published.params.uri, uri);
          assert.deepEqual(published.params.diagnostics, [], `${name}.asm`);
        }
      } finally {
        client.close();
      }
    });

    it('main.asm still loads with no error next to macro.asm', async () => {
      const { client, response } = await openDefaultProject(ctx, 'main.asm');
      try {
        assert.ok(response.result, `load %main.asm failed: ${JSON.stringify(response.error)}`);
        const details = macrosExpanded(response);
        assert.equal(details.ok, true);
        assert.equal(details.hasMacros, false);
        assert.equal(details.text, DEFAULT_MAIN_SOURCE);
        assert.ok(symbolTable(response.result.events).has('TABLE'), 'main.asm was assembled');
      } finally {
        client.close();
      }
    });
  });

  describe('the Interrupts project', () => {
    // A service call, a typed line through the I/O interrupt, and the timer that ends the run.
    it('interrupts.asm prints [SVC 3], echoes the typed line and ends with [TIMER] at HALT', async () => {
      const { sessionId, projectId } = await sessionWithProject(ctx.api, {
        name: 'Interrupts',
        architecture: 'SIC-XE',
        files: { 'interrupts.asm': DEFAULT_INTERRUPTS_SOURCE },
      });
      const client = await openSimulator(ctx.server.wsUrl);
      try {
        const project = await client.command(`load $${sessionId}/${projectId}`);
        assert.ok(project.result, `load $ failed: ${JSON.stringify(project.error)}`);
        const loaded = await client.command('load %interrupts.asm');
        assert.ok(loaded.result, `load failed: ${JSON.stringify(loaded.error)}`);
        const symbols = symbolTable(loaded.result.events);
        assert.ok(symbols.has('COUNT') && symbols.has('SVCH') && symbols.has('IOH') && symbols.has('TIMH'));

        const events = [];
        const run = async (command) => {
          const response = await client.command(command);
          assert.ok(response.result, `${command}: ${JSON.stringify(response.error)}`);
          events.push(...response.result);
          return response.result;
        };
        const taken = (list) => list.filter((event) => event.type === 'InterruptTaken').map((event) => event.class);

        // The service call: LPS, STI, SVC and its handler.
        const first = await run('step 90');
        assert.deepEqual(taken(first), [1]);
        // The line the user types signals channel F.
        await run('input OK');
        const second = await run('step 60');
        assert.deepEqual(taken(second), [4]);
        // The timer, 300 instructions after STI, runs the last handler and stops.
        const third = await run('step 2000');
        assert.deepEqual(taken(third), [3]);
        assert.equal(third.filter((event) => event.type === 'ProgramHalted').length, 1);

        const text = events
          .filter((event) => event.type === 'DeviceWrite' && event.device === 5)
          .map((event) => String.fromCharCode(event.byte))
          .join('');
        assert.equal(text, '[SVC 3]\nOK\n[TIMER]\n');

        // The main loop counted laps in COUNT until the timer ended the run.
        const count = events
          .filter((event) => event.type === 'MemoryWrite' && event.address === symbols.get('COUNT'))
          .at(-1);
        assert.ok(count && count.value.reduce((sum, byte) => sum * 256 + byte, 0) > 0, 'COUNT holds the laps');
      } finally {
        client.close();
      }
    });
    // `interrupt F1` makes the handler wait in RD; the line typed then must not cause a second, empty
    // interrupt once the handler returns: channel F means "F1 has unread input".
    it('interrupts.asm: a line typed while the handler waits in RD is taken once', async () => {
      const { sessionId, projectId } = await sessionWithProject(ctx.api, {
        name: 'Interrupts',
        architecture: 'SIC-XE',
        files: { 'interrupts.asm': DEFAULT_INTERRUPTS_SOURCE },
      });
      const client = await openSimulator(ctx.server.wsUrl);
      try {
        await client.command(`load $${sessionId}/${projectId}`);
        await client.command('load %interrupts.asm');
        const events = [];
        const run = async (command) => {
          const response = await client.command(command);
          assert.ok(response.result, `${command}: ${JSON.stringify(response.error)}`);
          const list = Array.isArray(response.result) ? response.result : response.result.events;
          events.push(...list);
          return list;
        };
        await run('step 90');
        await run('interrupt F1');
        const waiting = await run('step 60');
        assert.equal(waiting.filter((event) => event.type === 'InputRequested').length, 1, 'the handler waits for the line');
        await run('input OK');
        await run('step 2000');
        const classes = events.filter((event) => event.type === 'InterruptTaken').map((event) => event.class);
        assert.deepEqual(classes, [1, 4, 3], 'one I/O interrupt, however the line arrived');
        const text = events.filter((event) => event.type === 'DeviceWrite' && event.device === 5)
          .map((event) => String.fromCharCode(event.byte)).join('');
        assert.equal(text, '[SVC 3]\nOK\n[TIMER]\n');
      } finally {
        client.close();
      }
    });
    // The Controller (channel 1) and the Clock (channel 2) signal class IV too: the handler tells them
    // apart by ICODE.
    it('interrupts.asm: the class IV handler echoes the Controller byte and counts the Clock ticks', async () => {
      const { sessionId, projectId } = await sessionWithProject(ctx.api, {
        name: 'Interrupts',
        architecture: 'SIC-XE',
        files: { 'interrupts.asm': DEFAULT_INTERRUPTS_SOURCE },
      });
      const client = await openSimulator(ctx.server.wsUrl);
      try {
        await client.command(`load $${sessionId}/${projectId}`);
        const loaded = await client.command('load %interrupts.asm');
        const symbols = symbolTable(loaded.result.events);
        const events = [];
        const run = async (command) => {
          const response = await client.command(command);
          assert.ok(response.result, `${command}: ${JSON.stringify(response.error)}`);
          const list = Array.isArray(response.result) ? response.result : response.result.events ?? [];
          events.push(...list);
          return list;
        };
        await run('device attach 10 latch');
        await run('device attach 20 clock');
        await run('step 90'); // LPS, STI and the service call
        await run('device set 10 2a');
        await run('interrupt 10');
        await run('step 80');
        await run('interrupt 20');
        await run('step 40');
        await run('interrupt 20');
        await run('step 40');
        const text = events.filter((event) => event.type === 'DeviceWrite' && event.device === 5)
          .map((event) => String.fromCharCode(event.byte)).join('');
        assert.equal(text, '[SVC 3]\n2A\n', 'the Controller byte as two hex digits; the ticks write nothing');
        const ticks = events.filter((event) => event.type === 'MemoryWrite' && event.address === symbols.get('TICKS')).at(-1);
        assert.deepEqual(ticks?.value, [0, 0, 2], 'two Clock ticks counted');
        const classes = events.filter((event) => event.type === 'InterruptTaken').map((event) => event.class);
        assert.deepEqual(classes, [1, 4, 4, 4]);
      } finally {
        client.close();
      }
    });
  });
}
