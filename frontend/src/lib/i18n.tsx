"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";

// Interface strings in English and Brazilian Portuguese. Course terms (MCDEFN,
// MCEND, MASMAPRG.ASM, d, e, mnemonics) and the machine log stay as written.
const en = {
    "app.name": "SIC/XE Simulator",
    "app.tagline": "Assembler, macro processor and machine for the SIC/XE course",
    "lang.label": "Interface language",

    "projects.heading": "Projects",
    "projects.new": "New project",
    "projects.search": "Search projects or files",
    "projects.loading": "Loading projects",
    "projects.noMatch": "No matching projects",
    "projects.noMatchHint": "Try another project, architecture, or file name.",
    "projects.empty": "No projects yet",
    "projects.emptyHint": "Create a project to write SIC/XE assembly and run it in the simulator.",
    "projects.create": "Create project",
    "projects.creating": "Creating…",
    "projects.dialogTitle": "Create a project",
    "projects.name": "Project name",
    "projects.namePlaceholder": "e.g. String utilities",
    "projects.architecture": "Architecture",
    "projects.cancel": "Cancel",
    "projects.storage": "Projects are saved in this browser",
    "projects.files": "{count} files",
    "projects.file": "1 file",
    "projects.showFiles": "Show files for {title}",
    "projects.hideFiles": "Hide files for {title}",
    "projects.noFiles": "No files in this project.",
    "projects.moreFiles": "and {count} more files",
    "projects.loadFailed": "Could not load projects",
    "projects.loadFailedDetail": "The project list is unavailable.",
    "projects.noArch": "No architecture available",
    "projects.noArchDetail": "The simulator could not retrieve an architecture for a new project.",
    "projects.createFailed": "Could not create project",
    "projects.createFailedDetail": "The project could not be saved.",

    "top.back": "All projects",
    "top.run": "Run",
    "top.runFile": "Run · 1 file",
    "top.runFiles": "Run · {count} files",
    "top.loadAt": "at",
    "top.loadAddress": "Load address",
    "top.loadAddressHint": "Hexadecimal address where the loader places the program (PROGADDR)",
    "top.loadAddressInvalid": "Not an address of this memory",
    "top.linkVariant": "Link variant",
    "top.linkVariantHint": "Linker only: the loader adds the load address (PROG.out keeps M records). Linker-relocator: the linker adds it and the loader is absolute (no M records).",
    "top.variantLinker": "Linker only",
    "top.variantRelocator": "Linker-relocator",
    "top.runHint": "Assemble and load the open file (F5)",
    "top.step": "Step",
    "top.stepHint": "Execute one instruction (F10)",
    "top.continue": "Continue",
    "top.pause": "Pause",
    "top.continueHint": "Run the program until HALT, Pause, an error or an input (F8)",
    "top.pauseHint": "Pause the program (F8)",
    "top.reset": "Reset",
    "top.resetHint": "Reset registers and PC to the program start",
    "top.clear": "Clear",
    "top.clearHint": "Clear memory, assembly data and registers",
    "top.clearConfirm": "Clear memory, assembly data and registers? The program must be run again.",
    "top.commands": "Commands",

    "status.loaded": "Loaded: {file}",
    "status.nothingLoaded": "No program loaded",

    "palette.heading": "Simulator",
    "palette.placeholder": "Type a command…",
    "palette.empty": "No commands found.",
    "palette.run": "Run: assemble and load the open file",
    "palette.step": "Step: execute one instruction",
    "palette.continue": "Continue: run the program",
    "palette.pause": "Pause the running program",
    "palette.reset": "Reset registers and PC",
    "palette.clear": "Clear memory and registers",

    "resize.explorer": "Resize file explorer",
    "resize.terminal": "Resize terminal",
    "resize.output": "Resize MASMAPRG.ASM pane",
    "resize.machine": "Resize machine panel",

    "explorer.title": "Explorer",
    "explorer.newFileIn": "New file in {folder}",
    "explorer.newFolderIn": "New folder in {folder}",
    "explorer.project": "project",
    "explorer.rename": "Rename selected item",
    "explorer.delete": "Delete selected item",
    "explorer.renamePrompt": "Rename",
    "explorer.deleteFile": "Delete this file?",
    "explorer.deleteFolder": "Delete this folder?",
    "explorer.generated": "generated",
    "explorer.includeInLink": "Include {file} in the link",
    "explorer.entry": "entry",
    "explorer.entryHint": "Holds ENTRY: the linked program starts here",

    "editor.generated": "generated",
    "editor.showOutput": "Show {file}",
    "editor.hideOutput": "Hide {file}",
    "editor.generatedPane": "Generated files",
    "editor.generatedFiles": "generated files",
    "editor.newFilePrompt": "New file name",
    "editor.newFolderPrompt": "New folder name",
    "editor.renameFilePrompt": "Rename file",
    "editor.loading": "Loading project…",
    "editor.notFound": "Project not found.",
    "editor.openFailed": "Could not open project",

    "error.close": "Close error message",
    "error.dismiss": "Dismiss",
    "error.reserved": "Reserved name",
    "error.reservedGenerated": "{name} is generated by the macro processor and cannot be created manually.",
    "error.reservedOutput": "{name} is reserved for the macro processor output.",
    "error.exists": "Name already exists",
    "error.existsNamed": "An item named “{name}” already exists here.",
    "error.existsHere": "An item with that name already exists in this folder.",
    "error.cannotMove": "Cannot move items",
    "error.moveReserved": "That name is reserved for the macro processor output.",
    "error.moveExists": "The destination already contains an item with the same name.",
    "error.noSource": "No source file",
    "error.noSourceDetail": "Add an assembly source file before starting the simulator.",
    "error.requestFailed": "Simulator request failed",
    "error.requestFailedDetail": "The simulator could not complete the request.",

    "term.title": "Terminal",
    "term.ready": "Ready",
    "term.assembling": "Assembling {file}",
    "term.linking": "Linking {files} at {address}",
    "term.loaded": "Loaded {file}",
    "term.stepping": "Stepping one instruction",
    "term.resetting": "Resetting registers and program counter",
    "term.clearing": "Clearing machine state",
    "term.commands": "Available commands",
    "term.helpRun": "Assemble and load the open file",
    "term.helpStep": "Execute one instruction",
    "term.helpContinue": "Run the program until HALT, Pause, an error or an input",
    "term.helpPause": "Pause a running program",
    "term.paused": "Paused",
    "term.halted": "Program halted (HALT)",
    "term.autoPaused": "Paused after {count} instructions. Continue to go on.",
    "term.running": "The program is running. Pause it first.",
    "term.inputPrompt": "F1",
    "term.waitingInput": "Waiting for input on device F1. Type a line and press Enter.",
    "term.helpReset": "Reset registers and PC",
    "term.helpClearMachine": "Clear memory and registers",
    "term.helpClear": "Clear terminal output",
    "term.helpHelp": "Show this message",
    "term.unknown": "Unknown command: {command}. Type 'help' for commands.",

    "exec.label": "Execution view",
    "exec.noArch": "No architecture loaded. Open a project to start the simulator.",
    "cpu.registers": "Registers",
    "cpu.memory": "Memory",
    "cpu.address": "Address",
    "cpu.pc": "Program counter",
    "cpu.pcAt": "Program counter: {address}",

    "speed.title": "Speed",
    "speed.presets": "Speed presets",
    "speed.slider": "Speed (logarithmic scale)",
    "speed.value": "Instructions per second",
    "speed.unit": "/s",
    "speed.max": "MAX",
    "speed.readout": "{speed} instr/s",
    "speed.readoutMax": "MAX (no waiting)",

    "asm.tab": "Assembler",
    "asm.symbolTable": "Symbol table",
    "asm.noSymbols": "No symbol table yet. Run a program to see the symbols the assembler defines.",
    "asm.emptySymbols": "The assembled program defines no symbols.",
    "asm.symbol": "Symbol",
    "asm.value": "Value",
    "tabs.remove": "Remove {tab}",
    "tool.controller": "Controller",
    "tools.interruptsUnavailable": "Interrupts are not available in this backend yet",
    "ctl.device": "Device number (hex)",
    "ctl.channel": "channel {channel}",
    "ctl.trigger": "Trigger",
    "ctl.trigger.press": "On press",
    "ctl.trigger.release": "On release",
    "ctl.trigger.change": "On change",
    "ctl.button.a": "A",
    "ctl.button.b": "B",
    "ctl.button.select": "Select",
    "ctl.button.start": "Start",
    "ctl.button.up": "Up",
    "ctl.button.down": "Down",
    "ctl.button.left": "Left",
    "ctl.button.right": "Right",
    "ctl.changeKey": "Change key for {button}",
    "ctl.change": "Change",
    "ctl.pressKey": "Press a key… {reserved}",
    "ctl.escReserved": "Esc is reserved for leaving full screen",
    "ctl.byte": "Button byte",
    "ctl.deviceInvalid": "Use one or two hex digits (00 to FF)",
    "ctl.deviceReserved": "Device F1 and 05 are reserved for the terminal",
    "ctl.deviceDuplicate": "Device {device} is already used by another tool",
    "preset.label": "Preset",
    "preset.placeholder": "Choose or name a preset",
    "preset.saveAs": "Save as preset “{name}”",
    "preset.saveChanges": "Save changes to “{name}”",
    "preset.shareGlobal": "Share with every project",
    "preset.projectOnly": "Only for this project",
    "preset.delete": "Delete preset {name}",
    "preset.deleteConfirm": "Delete the preset “{name}”?",
    "preset.taken": "A preset named “{name}” already exists in this list",
    "preset.failed": "The preset could not be changed",
    "tools.add": "Add tool",
    "tools.addHeading": "Devices",
    "tools.none": "No tools available yet",
    "tools.single": "Already added",
    "tools.goHeading": "Tabs",
    "tools.addPlaceholder": "Add a tool…",
    "tools.goPlaceholder": "Go to tab…",
    "palette.addTool": "Add Tool",
    "palette.goToTab": "Go to tab",
    "bottom.label": "Bottom panel",
    "bottom.terminal": "Terminal",
    "bottom.screen": "Screen",
    "bottom.noScreen": "No video device. Add a PPU tool.",
    "bottom.escHint": "Press Esc to exit full screen",
    "asm.literalTable": "Literal table (LITTAB)",
    "asm.literal": "Literal",
    "asm.length": "Length",
    "asm.address": "Address",

    "link.tab": "Linker",
    "link.view": "Linker view",
    "link.tables": "Tables",
    "link.trace": "Trace",
    "link.traceList": "Linker trace",
    "link.empty": "Run a program to see the linker and the loader",
    "link.estab": "External symbol table (ESTAB)",
    "link.bandHover": "`{file}` · **{section}**\n\nLoaded at {start}–{end} ({length} bytes). Click to open the section.",
    "link.estabTitle": "ESTAB",
    "link.section": "Section",
    "link.symbol": "Symbol",
    "link.address": "Address",
    "link.length": "Length",
    "link.origin": "Origin",
    "link.loadAddress": "Load address {address}",
    "link.variantLinker": "Variant: linker only (the loader relocates)",
    "link.variantRelocator": "Variant: linker-relocator (the linker relocates; absolute loader)",
    "link.pass1": "Pass 1",
    "link.pass2": "Pass 2",
    "link.loader": "Loader",
    "macro.tab": "Macros",
    "macro.view": "Macro processor view",
    "macro.tables": "Tables",
    "macro.trace": "Trace",
    "macro.empty": "Run a program that uses MCDEFN to see the macro processor",
    "macro.stopped": "The macro processor stopped",
    "macro.stoppedAt": "The macro processor stopped: {position} {message}",
    "macro.names": "Macros",
    "macro.nameTable": "Macro name table",
    "macro.name": "Name",
    "macro.prototype": "Prototype",
    "macro.lines": "Lines",
    "macro.definitions": "Definitions",
    "macro.redefined": "redefined",
    "macro.expansions": "Expansions",
    "macro.expansionTable": "Macro expansion table",
    "macro.macro": "Macro",
    "macro.arguments": "Arguments",
    "macro.output": "Output",

    "trace.truncated": "Trace truncated at 5000 steps",
    "trace.previous": "Previous step",
    "trace.next": "Next step",
    "trace.step": "Trace step",
    "trace.mode": "Mode",
    "trace.legend": "d: definition depth · e: reading from an expansion",
    "trace.table": "Macro processor trace",
    "trace.colStep": "Step",
    "trace.colRead": "Read",
    "trace.colText": "Text",
    "trace.colAction": "Action",
    "trace.normal": "Normal",
    "trace.definition": "Definition",
    "trace.expansion": "Expansion",
} as const;

export type MessageKey = keyof typeof en;

const pt: Record<MessageKey, string> = {
    "app.name": "Simulador SIC/XE",
    "app.tagline": "Montador, processador de macros e máquina da disciplina de SIC/XE",
    "lang.label": "Idioma da interface",

    "projects.heading": "Projetos",
    "projects.new": "Novo projeto",
    "projects.search": "Buscar projetos ou arquivos",
    "projects.loading": "Carregando projetos",
    "projects.noMatch": "Nenhum projeto encontrado",
    "projects.noMatchHint": "Tente outro projeto, arquitetura ou nome de arquivo.",
    "projects.empty": "Nenhum projeto ainda",
    "projects.emptyHint": "Crie um projeto para escrever assembly SIC/XE e executá-lo no simulador.",
    "projects.create": "Criar projeto",
    "projects.creating": "Criando…",
    "projects.dialogTitle": "Criar um projeto",
    "projects.name": "Nome do projeto",
    "projects.namePlaceholder": "ex.: Utilitários de string",
    "projects.architecture": "Arquitetura",
    "projects.cancel": "Cancelar",
    "projects.storage": "Os projetos ficam salvos neste navegador",
    "projects.files": "{count} arquivos",
    "projects.file": "1 arquivo",
    "projects.showFiles": "Mostrar arquivos de {title}",
    "projects.hideFiles": "Ocultar arquivos de {title}",
    "projects.noFiles": "Nenhum arquivo neste projeto.",
    "projects.moreFiles": "e mais {count} arquivos",
    "projects.loadFailed": "Não foi possível carregar os projetos",
    "projects.loadFailedDetail": "A lista de projetos não está disponível.",
    "projects.noArch": "Nenhuma arquitetura disponível",
    "projects.noArchDetail": "O simulador não conseguiu obter uma arquitetura para o novo projeto.",
    "projects.createFailed": "Não foi possível criar o projeto",
    "projects.createFailedDetail": "O projeto não pôde ser salvo.",

    "top.back": "Todos os projetos",
    "top.run": "Executar",
    "top.runFile": "Executar · 1 arquivo",
    "top.runFiles": "Executar · {count} arquivos",
    "top.loadAt": "em",
    "top.loadAddress": "Endereço de carga",
    "top.loadAddressHint": "Endereço hexadecimal onde o carregador coloca o programa (PROGADDR)",
    "top.loadAddressInvalid": "Não é um endereço desta memória",
    "top.linkVariant": "Variante de ligação",
    "top.linkVariantHint": "Apenas ligador: o carregador soma o endereço de carga (PROG.out mantém os registros M). Ligador-relocador: o ligador soma e o carregador é absoluto (sem registros M).",
    "top.variantLinker": "Apenas ligador",
    "top.variantRelocator": "Ligador-relocador",
    "top.runHint": "Montar e carregar o arquivo aberto (F5)",
    "top.step": "Passo",
    "top.stepHint": "Executar uma instrução (F10)",
    "top.continue": "Continuar",
    "top.pause": "Pausar",
    "top.continueHint": "Executar o programa até HALT, uma pausa, um erro ou uma entrada (F8)",
    "top.pauseHint": "Pausar o programa (F8)",
    "top.reset": "Reiniciar",
    "top.resetHint": "Reiniciar os registradores e o PC no início do programa",
    "top.clear": "Limpar",
    "top.clearHint": "Limpar memória, dados da montagem e registradores",
    "top.clearConfirm": "Limpar memória, dados da montagem e registradores? Será preciso executar o programa de novo.",
    "top.commands": "Comandos",

    "status.loaded": "Carregado: {file}",
    "status.nothingLoaded": "Nenhum programa carregado",

    "palette.heading": "Simulador",
    "palette.placeholder": "Digite um comando…",
    "palette.empty": "Nenhum comando encontrado.",
    "palette.run": "Executar: montar e carregar o arquivo aberto",
    "palette.step": "Passo: executar uma instrução",
    "palette.continue": "Continuar: executar o programa",
    "palette.pause": "Pausar o programa em execução",
    "palette.reset": "Reiniciar registradores e PC",
    "palette.clear": "Limpar memória e registradores",

    "resize.explorer": "Redimensionar o explorador de arquivos",
    "resize.terminal": "Redimensionar o terminal",
    "resize.output": "Redimensionar o painel do MASMAPRG.ASM",
    "resize.machine": "Redimensionar o painel da máquina",

    "explorer.title": "Explorador",
    "explorer.newFileIn": "Novo arquivo em {folder}",
    "explorer.newFolderIn": "Nova pasta em {folder}",
    "explorer.project": "projeto",
    "explorer.rename": "Renomear item selecionado",
    "explorer.delete": "Excluir item selecionado",
    "explorer.renamePrompt": "Renomear",
    "explorer.deleteFile": "Excluir este arquivo?",
    "explorer.deleteFolder": "Excluir esta pasta?",
    "explorer.generated": "gerado",
    "explorer.includeInLink": "Incluir {file} na ligação",
    "explorer.entry": "entrada",
    "explorer.entryHint": "Contém ENTRY: o programa ligado começa aqui",

    "editor.generated": "gerado",
    "editor.showOutput": "Mostrar {file}",
    "editor.hideOutput": "Ocultar {file}",
    "editor.generatedPane": "Arquivos gerados",
    "editor.generatedFiles": "arquivos gerados",
    "editor.newFilePrompt": "Nome do novo arquivo",
    "editor.newFolderPrompt": "Nome da nova pasta",
    "editor.renameFilePrompt": "Renomear arquivo",
    "editor.loading": "Carregando projeto…",
    "editor.notFound": "Projeto não encontrado.",
    "editor.openFailed": "Não foi possível abrir o projeto",

    "error.close": "Fechar mensagem de erro",
    "error.dismiss": "Fechar",
    "error.reserved": "Nome reservado",
    "error.reservedGenerated": "{name} é gerado pelo processador de macros e não pode ser criado manualmente.",
    "error.reservedOutput": "{name} é reservado para a saída do processador de macros.",
    "error.exists": "O nome já existe",
    "error.existsNamed": "Já existe um item chamado “{name}” aqui.",
    "error.existsHere": "Já existe um item com esse nome nesta pasta.",
    "error.cannotMove": "Não foi possível mover os itens",
    "error.moveReserved": "Esse nome é reservado para a saída do processador de macros.",
    "error.moveExists": "O destino já tem um item com o mesmo nome.",
    "error.noSource": "Nenhum arquivo-fonte",
    "error.noSourceDetail": "Adicione um arquivo-fonte assembly antes de iniciar o simulador.",
    "error.requestFailed": "A requisição ao simulador falhou",
    "error.requestFailedDetail": "O simulador não conseguiu concluir a requisição.",

    "term.title": "Terminal",
    "term.ready": "Pronto",
    "term.assembling": "Montando {file}",
    "term.linking": "Ligando {files} em {address}",
    "term.loaded": "{file} carregado",
    "term.stepping": "Executando uma instrução",
    "term.resetting": "Reiniciando registradores e contador de programa",
    "term.clearing": "Limpando o estado da máquina",
    "term.commands": "Comandos disponíveis",
    "term.helpRun": "Montar e carregar o arquivo aberto",
    "term.helpStep": "Executar uma instrução",
    "term.helpContinue": "Executar o programa até HALT, uma pausa, um erro ou uma entrada",
    "term.helpPause": "Pausar o programa em execução",
    "term.paused": "Pausado",
    "term.halted": "Programa terminou (HALT)",
    "term.autoPaused": "Pausado após {count} instruções. Continue para seguir.",
    "term.running": "O programa está em execução. Pause-o primeiro.",
    "term.inputPrompt": "F1",
    "term.waitingInput": "Aguardando entrada no dispositivo F1. Digite uma linha e aperte Enter.",
    "term.helpReset": "Reiniciar registradores e PC",
    "term.helpClearMachine": "Limpar memória e registradores",
    "term.helpClear": "Limpar a saída do terminal",
    "term.helpHelp": "Mostrar esta mensagem",
    "term.unknown": "Comando desconhecido: {command}. Digite 'help' para ver os comandos.",

    "exec.label": "Visão de execução",
    "exec.noArch": "Nenhuma arquitetura carregada. Abra um projeto para iniciar o simulador.",
    "cpu.registers": "Registradores",
    "cpu.memory": "Memória",
    "cpu.address": "Endereço",
    "cpu.pc": "Contador de programa",
    "cpu.pcAt": "Contador de programa: {address}",

    "speed.title": "Velocidade",
    "speed.presets": "Velocidades prontas",
    "speed.slider": "Velocidade (escala logarítmica)",
    "speed.value": "Instruções por segundo",
    "speed.unit": "/s",
    "speed.max": "MAX",
    "speed.readout": "{speed} instr/s",
    "speed.readoutMax": "MAX (sem espera)",

    "asm.tab": "Montador",
    "asm.symbolTable": "Tabela de símbolos",
    "asm.noSymbols": "Ainda não há tabela de símbolos. Execute um programa para ver os símbolos definidos pelo montador.",
    "asm.emptySymbols": "O programa montado não define símbolos.",
    "asm.symbol": "Símbolo",
    "asm.value": "Valor",
    "tabs.remove": "Remover {tab}",
    "tool.controller": "Controle",
    "tools.interruptsUnavailable": "Interrupções ainda não disponíveis neste backend",
    "ctl.device": "Número do dispositivo (hex)",
    "ctl.channel": "canal {channel}",
    "ctl.trigger": "Gatilho",
    "ctl.trigger.press": "Ao pressionar",
    "ctl.trigger.release": "Ao soltar",
    "ctl.trigger.change": "Ao mudar",
    "ctl.button.a": "A",
    "ctl.button.b": "B",
    "ctl.button.select": "Select",
    "ctl.button.start": "Start",
    "ctl.button.up": "Cima",
    "ctl.button.down": "Baixo",
    "ctl.button.left": "Esquerda",
    "ctl.button.right": "Direita",
    "ctl.changeKey": "Mudar a tecla de {button}",
    "ctl.change": "Mudar",
    "ctl.pressKey": "Pressione uma tecla… {reserved}",
    "ctl.escReserved": "Esc é reservado para sair da tela cheia",
    "ctl.byte": "Byte dos botões",
    "ctl.deviceInvalid": "Use um ou dois dígitos hexadecimais (00 a FF)",
    "ctl.deviceReserved": "Os dispositivos F1 e 05 são reservados ao terminal",
    "ctl.deviceDuplicate": "O dispositivo {device} já é usado por outra ferramenta",
    "preset.label": "Predefinição",
    "preset.placeholder": "Escolha ou dê nome a uma predefinição",
    "preset.saveAs": "Salvar como predefinição “{name}”",
    "preset.saveChanges": "Salvar alterações em “{name}”",
    "preset.shareGlobal": "Compartilhar com todos os projetos",
    "preset.projectOnly": "Somente neste projeto",
    "preset.delete": "Excluir predefinição {name}",
    "preset.deleteConfirm": "Excluir a predefinição “{name}”?",
    "preset.taken": "Já existe uma predefinição chamada “{name}” nesta lista",
    "preset.failed": "Não foi possível alterar a predefinição",
    "tools.add": "Adicionar ferramenta",
    "tools.addHeading": "Dispositivos",
    "tools.none": "Nenhuma ferramenta disponível ainda",
    "tools.single": "Já adicionada",
    "tools.goHeading": "Abas",
    "tools.addPlaceholder": "Adicionar uma ferramenta…",
    "tools.goPlaceholder": "Ir para a aba…",
    "palette.addTool": "Adicionar ferramenta",
    "palette.goToTab": "Ir para aba",
    "bottom.label": "Painel inferior",
    "bottom.terminal": "Terminal",
    "bottom.screen": "Tela",
    "bottom.noScreen": "Nenhum dispositivo de vídeo. Adicione uma ferramenta PPU.",
    "bottom.escHint": "Pressione Esc para sair da tela cheia",
    "asm.literalTable": "Tabela de literais (LITTAB)",
    "asm.literal": "Literal",
    "asm.length": "Tamanho",
    "asm.address": "Endereço",

    "link.tab": "Ligador",
    "link.view": "Visão do ligador",
    "link.tables": "Tabelas",
    "link.trace": "Rastreio",
    "link.traceList": "Rastreio do ligador",
    "link.empty": "Execute um programa para ver o ligador e o carregador",
    "link.estab": "Tabela de símbolos externos (ESTAB)",
    "link.bandHover": "`{file}` · **{section}**\n\nCarregada em {start}–{end} ({length} bytes). Clique para abrir a seção.",
    "link.estabTitle": "ESTAB",
    "link.section": "Seção",
    "link.symbol": "Símbolo",
    "link.address": "Endereço",
    "link.length": "Tamanho",
    "link.origin": "Origem",
    "link.loadAddress": "Endereço de carga {address}",
    "link.variantLinker": "Variante: apenas um ligador (o carregador reloca)",
    "link.variantRelocator": "Variante: ligador-relocador (o ligador reloca; carregador absoluto)",
    "link.pass1": "Passagem 1",
    "link.pass2": "Passagem 2",
    "link.loader": "Carregador",
    "macro.tab": "Macros",
    "macro.view": "Visão do processador de macros",
    "macro.tables": "Tabelas",
    "macro.trace": "Rastreio",
    "macro.empty": "Execute um programa que use MCDEFN para ver o processador de macros",
    "macro.stopped": "O processador de macros parou",
    "macro.stoppedAt": "O processador de macros parou: {position} {message}",
    "macro.names": "Macros",
    "macro.nameTable": "Tabela de nomes de macros",
    "macro.name": "Nome",
    "macro.prototype": "Protótipo",
    "macro.lines": "Linhas",
    "macro.definitions": "Definições",
    "macro.redefined": "redefinida",
    "macro.expansions": "Expansões",
    "macro.expansionTable": "Tabela de expansões",
    "macro.macro": "Macro",
    "macro.arguments": "Argumentos",
    "macro.output": "Saída",

    "trace.truncated": "Rastreio truncado em 5000 passos",
    "trace.previous": "Passo anterior",
    "trace.next": "Próximo passo",
    "trace.step": "Passo do rastreio",
    "trace.mode": "Modo",
    "trace.legend": "d: nível de definição · e: lendo de uma expansão",
    "trace.table": "Rastreio do processador de macros",
    "trace.colStep": "Passo",
    "trace.colRead": "Leitura",
    "trace.colText": "Texto",
    "trace.colAction": "Ação",
    "trace.normal": "Normal",
    "trace.definition": "Definição",
    "trace.expansion": "Expansão",
};

export type Lang = "en" | "pt";
type Vars = Record<string, string | number>;
export type Translate = (key: MessageKey, vars?: Vars) => string;

const catalogs: Record<Lang, Record<MessageKey, string>> = { en, pt };
const STORAGE_KEY = "sicxe-lang";

function format(template: string, vars?: Vars): string {
    return vars ? template.replace(/\{(\w+)\}/g, (match, name: string) => String(vars[name] ?? match)) : template;
}

type I18n = { lang: Lang; setLang: (lang: Lang) => void; t: Translate };

// Without a provider (tests, isolated components) the interface is English.
const I18nContext = createContext<I18n>({ lang: "en", setLang: () => {}, t: (key, vars) => format(en[key], vars) });

// The chosen language lives in localStorage; this keeps it for the visit when storage is blocked.
let sessionLang: Lang | null = null;
const listeners = new Set<() => void>();

function storedLang(): Lang {
    if (sessionLang) return sessionLang;
    try {
        const stored = localStorage.getItem(STORAGE_KEY);
        if (stored === "en" || stored === "pt") return stored;
    } catch {
        // Storage blocked: fall back to the browser language.
    }
    return navigator.languages?.some((language) => language.toLowerCase().startsWith("pt")) ? "pt" : "en";
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    window.addEventListener("storage", listener); // another tab switched
    return () => {
        listeners.delete(listener);
        window.removeEventListener("storage", listener);
    };
}

function storeLang(next: Lang): void {
    try {
        localStorage.setItem(STORAGE_KEY, next);
    } catch {
        sessionLang = next;
    }
    listeners.forEach((listener) => listener());
}

export function I18nProvider({ children }: { children: ReactNode }) {
    // English on the server render; the browser's choice applies on hydration.
    const lang = useSyncExternalStore(subscribe, storedLang, () => "en" as const);
    useEffect(() => {
        document.documentElement.lang = lang === "pt" ? "pt-BR" : "en";
    }, [lang]);

    const setLang = useCallback((next: Lang) => storeLang(next), []);
    const t = useCallback<Translate>((key, vars) => format(catalogs[lang][key], vars), [lang]);
    const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t]);
    return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
    return useContext(I18nContext);
}

export function useT(): Translate {
    return useContext(I18nContext).t;
}

export function LanguageSwitch() {
    const { lang, setLang, t } = useI18n();
    return (
        <div role="group" aria-label={t("lang.label")} className="flex shrink-0 overflow-hidden rounded border border-zinc-700 text-xs">
            {(["en", "pt"] as const).map((option) => (
                <button
                    key={option}
                    type="button"
                    lang={option === "pt" ? "pt-BR" : "en"}
                    aria-pressed={lang === option}
                    onClick={() => setLang(option)}
                    className="px-2 py-1 font-medium uppercase text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-400 aria-pressed:bg-zinc-700 aria-pressed:text-white"
                >
                    {option === "pt" ? "PT" : "EN"}
                </button>
            ))}
        </div>
    );
}
