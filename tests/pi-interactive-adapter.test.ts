import { describe, expect, it, vi } from 'vitest';
import type { InteractiveMode } from '@earendil-works/pi-coding-agent';

import { createPiInteractiveAdapter } from '../src/main/pi-interactive-adapter';

function interactiveModeStub(value: {
  readonly editor?: { readonly setText?: unknown; readonly submitValue?: unknown };
  readonly provider?: unknown;
  readonly providerFactory?: () => unknown;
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
  return mode as unknown as InteractiveMode;
}

describe('pi interactive adapter', () => {
  it('reads command capabilities and submits through the editor', () => {
    const setText = vi.fn();
    const submitValue = vi.fn();
    const adapter = createPiInteractiveAdapter(
      interactiveModeStub({
        editor: { setText, submitValue },
        provider: {
          commands: [
            { name: 'model', description: 'Select a model', argumentHint: '<model>' },
            { value: 'extension-command', description: '[extension] Run it' },
            { name: '' },
            null,
          ],
        },
      }),
    );

    expect(adapter.commands).toEqual([
      { name: 'model', description: 'Select a model', argumentHint: '<model>' },
      { name: 'extension-command', description: '[extension] Run it' },
    ]);
    adapter.submitPrompt('/skill:grill-with-docs');
    expect(setText).toHaveBeenCalledWith('/skill:grill-with-docs');
    expect(submitValue).toHaveBeenCalledTimes(1);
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
    expect(missingEditor.commands).toEqual([{ name: 'model' }]);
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
