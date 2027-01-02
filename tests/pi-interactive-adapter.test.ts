import { describe, expect, it, vi } from 'vitest';
import type { InteractiveMode } from '@earendil-works/pi-coding-agent';

import { createPiInteractiveAdapter } from '../src/main/pi-interactive-adapter';

function interactiveModeStub(value: {
  readonly editor?: { readonly setText?: unknown; readonly submitValue?: unknown };
  readonly provider?: unknown;
  readonly providerFactory?: () => unknown;
  readonly session?: unknown;
}): InteractiveMode {
  const mode: Record<string, unknown> = {};
  if (value.editor !== undefined) {
    mode['defaultEditor'] = value.editor;
  }
  if (value.providerFactory !== undefined) {
    mode['createBaseAutocompleteProvider'] = value.providerFactory;
  } else if (value.provider !== undefined) {
    mode['createBaseAutocompleteProvider'] = () => value.provider;
  }
  if (value.session !== undefined) {
    mode['session'] = value.session;
  }
  return mode as unknown as InteractiveMode;
}

describe('pi interactive adapter', () => {
  it('reads command capabilities with pi metadata and submits through the editor', () => {
    const setText = vi.fn();
    const submitValue = vi.fn();
    const adapter = createPiInteractiveAdapter(
      interactiveModeStub({
        editor: { setText, submitValue },
        session: {
          promptTemplates: [{ name: 'review', description: 'Review code' }],
          extensionRunner: {
            getRegisteredCommands: () => [
              { name: 'deploy', invocationName: 'extension-command', description: 'Run it' },
            ],
          },
          resourceLoader: {
            getSkills: () => ({ skills: [{ name: 'grill-with-docs' }] }),
          },
        },
        provider: {
          commands: [
            { name: 'model', description: 'Select a model', argumentHint: '<model>' },
            { name: 'extension-command', description: '[u] Run it' },
            { name: 'skill:grill-with-docs', description: '[u] Grill the docs' },
            { value: 'review', description: '[u] Review code' },
            { name: '' },
            null,
          ],
        },
      }),
    );

    expect(adapter.commands).toEqual([
      {
        name: 'model',
        description: 'Select a model',
        argumentHint: '<model>',
        kind: 'command',
        commandType: 'builtin',
      },
      {
        name: 'extension-command',
        description: '[u] Run it',
        kind: 'command',
        commandType: 'extension',
      },
      {
        name: 'skill:grill-with-docs',
        description: '[u] Grill the docs',
        kind: 'skill',
      },
      {
        name: 'review',
        description: '[u] Review code',
        kind: 'command',
        commandType: 'prompt',
      },
    ]);
    adapter.submitPrompt('/skill:grill-with-docs');
    expect(setText).toHaveBeenCalledWith('/skill:grill-with-docs');
    expect(submitValue).toHaveBeenCalledTimes(1);
  });

  it('falls back to prefix and builtin classification when session metadata is missing', () => {
    const adapter = createPiInteractiveAdapter(
      interactiveModeStub({
        provider: {
          commands: [
            { name: 'model', description: 'Select a model' },
            { name: 'skill:grill-with-docs', description: '[u] Grill the docs' },
          ],
        },
      }),
    );

    expect(adapter.commands).toEqual([
      { name: 'model', description: 'Select a model', kind: 'command', commandType: 'builtin' },
      { name: 'skill:grill-with-docs', description: '[u] Grill the docs', kind: 'skill' },
    ]);
  });

  it('returns no commands when the autocomplete capability is missing or fails', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(
      createPiInteractiveAdapter(
        interactiveModeStub({ editor: { setText: vi.fn(), submitValue: vi.fn() } }),
      ).commands,
    ).toEqual([]);
    expect(
      createPiInteractiveAdapter(
        interactiveModeStub({
          editor: { setText: vi.fn(), submitValue: vi.fn() },
          providerFactory: () => {
            throw new Error('provider failed');
          },
        }),
      ).commands,
    ).toEqual([]);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('throws a clear error on submit when editor capabilities are missing', () => {
    const missingEditor = createPiInteractiveAdapter(
      interactiveModeStub({ provider: { commands: [{ name: 'model' }] } }),
    );
    expect(missingEditor.commands).toEqual([
      { name: 'model', kind: 'command', commandType: 'builtin' },
    ]);
    expect(() => {
      missingEditor.submitPrompt('Fix it');
    }).toThrow('Pi interactive editor is unavailable');

    const partialEditor = createPiInteractiveAdapter(
      interactiveModeStub({ editor: { setText: vi.fn() } }),
    );
    expect(() => {
      partialEditor.submitPrompt('Fix it');
    }).toThrow('Pi interactive editor is unavailable');
  });
});
