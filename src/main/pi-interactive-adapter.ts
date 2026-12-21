import type { InteractiveMode } from '@earendil-works/pi-coding-agent';

import type { DraftCommand } from '../shared/draft-command';

export interface PiInteractiveAdapter {
  readonly commands: readonly DraftCommand[];
  submitPrompt(text: string): void;
}

interface EditorCapability {
  readonly setText: (text: string) => void;
  readonly submitValue: () => void;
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
