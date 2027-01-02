import type { InteractiveMode } from '@earendil-works/pi-coding-agent';

import type { DraftCommand } from '../shared/draft-command';
import type { CommandType } from '../shared/skills';

export interface PiInteractiveAdapter {
  readonly commands: readonly DraftCommand[];
  submitPrompt(text: string): void;
}

interface EditorCapability {
  readonly setText: (text: string) => void;
  readonly submitValue: () => void;
}

interface CommandClassification {
  readonly promptNames: ReadonlySet<string>;
  readonly extensionNames: ReadonlySet<string>;
  readonly skillNames: ReadonlySet<string>;
}

function collectNames(value: unknown, keys: readonly string[], names: Set<string>): void {
  if (!Array.isArray(value)) {
    return;
  }
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      continue;
    }
    const record = entry as Record<string, unknown>;
    for (const key of keys) {
      const name = record[key];
      if (typeof name === 'string' && name.length > 0) {
        names.add(name);
      }
    }
  }
}

function readCommandClassification(interactiveMode: InteractiveMode): CommandClassification {
  const promptNames = new Set<string>();
  const extensionNames = new Set<string>();
  const skillNames = new Set<string>();
  const session = (interactiveMode as unknown as { readonly session?: unknown }).session;
  if (typeof session !== 'object' || session === null) {
    return { promptNames, extensionNames, skillNames };
  }
  const record = session as Record<string, unknown>;
  collectNames(record['promptTemplates'], ['name'], promptNames);
  try {
    const runner = record['extensionRunner'];
    if (typeof runner === 'object' && runner !== null) {
      const getRegisteredCommands = (runner as Record<string, unknown>)['getRegisteredCommands'];
      if (typeof getRegisteredCommands === 'function') {
        collectNames(
          Reflect.apply(getRegisteredCommands as (...args: unknown[]) => unknown, runner, []),
          ['name', 'invocationName'],
          extensionNames,
        );
      }
    }
  } catch (error) {
    console.error('[pocockpit] failed to read pi extension commands:', error);
  }
  try {
    const resourceLoader = record['resourceLoader'];
    if (typeof resourceLoader === 'object' && resourceLoader !== null) {
      const getSkills = (resourceLoader as Record<string, unknown>)['getSkills'];
      if (typeof getSkills === 'function') {
        const loaded = Reflect.apply(
          getSkills as (...args: unknown[]) => unknown,
          resourceLoader,
          [],
        ) as { readonly skills?: unknown } | null | undefined;
        collectNames(loaded?.skills, ['name'], skillNames);
      }
    }
  } catch (error) {
    console.error('[pocockpit] failed to read pi skills:', error);
  }
  return { promptNames, extensionNames, skillNames };
}

function classifyCommand(
  name: string,
  classification: CommandClassification,
): Pick<DraftCommand, 'kind' | 'commandType'> {
  if (name.startsWith('skill:')) {
    const bareName = name.slice('skill:'.length);
    if (classification.skillNames.size === 0 || classification.skillNames.has(bareName)) {
      return { kind: 'skill' };
    }
  }
  const commandType: CommandType = classification.promptNames.has(name)
    ? 'prompt'
    : classification.extensionNames.has(name)
      ? 'extension'
      : 'builtin';
  return { kind: 'command', commandType };
}

function readCommands(interactiveMode: InteractiveMode): readonly DraftCommand[] {
  const source = interactiveMode as unknown as {
    readonly createBaseAutocompleteProvider?: () => unknown;
  };
  if (typeof source.createBaseAutocompleteProvider !== 'function') {
    return [];
  }
  let provider: unknown;
  try {
    provider = source.createBaseAutocompleteProvider();
  } catch (error) {
    console.error('[pocockpit] failed to read pi commands:', error);
    return [];
  }
  if (typeof provider !== 'object' || provider === null) {
    return [];
  }
  const rawCommands = (provider as { readonly commands?: unknown }).commands;
  if (!Array.isArray(rawCommands)) {
    return [];
  }
  const classification = readCommandClassification(interactiveMode);
  const commands: DraftCommand[] = [];
  for (const raw of rawCommands) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      continue;
    }
    const record = raw as Record<string, unknown>;
    const name =
      typeof record['name'] === 'string'
        ? record['name']
        : typeof record['value'] === 'string'
          ? record['value']
          : '';
    if (name.length === 0) {
      continue;
    }
    const description = record['description'];
    const argumentHint = record['argumentHint'];
    commands.push({
      name,
      ...(typeof description === 'string' && description.length > 0 ? { description } : {}),
      ...(typeof argumentHint === 'string' && argumentHint.length > 0 ? { argumentHint } : {}),
      ...classifyCommand(name, classification),
    });
  }
  return commands;
}

function readEditor(interactiveMode: InteractiveMode): EditorCapability | null {
  const rawEditor = (interactiveMode as unknown as { readonly defaultEditor?: unknown })
    .defaultEditor;
  if (typeof rawEditor !== 'object' || rawEditor === null) {
    return null;
  }
  const record = rawEditor as Record<string, unknown>;
  const setText = record['setText'];
  const submitValue = record['submitValue'];
  if (typeof setText !== 'function' || typeof submitValue !== 'function') {
    return null;
  }
  return {
    setText: (text: string): void => {
      Reflect.apply(setText as (...args: unknown[]) => unknown, rawEditor, [text]);
    },
    submitValue: (): void => {
      Reflect.apply(submitValue as (...args: unknown[]) => unknown, rawEditor, []);
    },
  };
}

export function createPiInteractiveAdapter(interactiveMode: InteractiveMode): PiInteractiveAdapter {
  const commands = readCommands(interactiveMode);
  const editor = readEditor(interactiveMode);
  return {
    commands,
    submitPrompt(text: string): void {
      if (editor === null) {
        throw new Error('Pi interactive editor is unavailable');
      }
      editor.setText(text);
      editor.submitValue();
    },
  };
}
