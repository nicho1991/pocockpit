import type { AutocompleteItem, AutocompleteProvider } from '@earendil-works/pi-tui';
import { describe, expect, it, vi } from 'vitest';

import {
  createSkillAutocompleteExtension,
  createSkillAutocompleteProvider,
  transformSkillAutocompleteItems,
} from '../src/main/skill-autocomplete-extension';
import type { SkillPresentation } from '../src/shared/skills';
import { createFakeExtensionApi } from './fake-extension-api';

const signal = new AbortController().signal;

const baseItems: readonly AutocompleteItem[] = [
  { value: 'model', label: 'model', description: 'Select a model' },
  { value: 'skill:grill-me', label: 'skill:grill-me', description: '[skill] Grill me' },
  { value: 'deploy', label: 'deploy', description: '[extension] Deploy app' },
  { value: 'skill:hidden', label: 'skill:hidden', description: '[skill] Hidden' },
  { value: 'skill:notes', label: 'skill:notes', description: '[u] Take notes' },
  { value: 'status', label: 'status' },
];

function providerWith(suggestions: { items: AutocompleteItem[]; prefix: string } | null): {
  readonly provider: AutocompleteProvider;
  readonly getSuggestions: ReturnType<typeof vi.fn>;
  readonly applyCompletion: ReturnType<typeof vi.fn>;
  readonly shouldTriggerFileCompletion: ReturnType<typeof vi.fn>;
} {
  const getSuggestions = vi.fn(() => Promise.resolve(suggestions));
  const applyCompletion = vi.fn(
    (_lines: string[], _cursorLine: number, _cursorCol: number, item: AutocompleteItem) => ({
      lines: [`/${item.value} `],
      cursorLine: 0,
      cursorCol: item.value.length + 2,
    }),
  );
  const shouldTriggerFileCompletion = vi.fn(() => true);
  return {
    provider: {
      triggerCharacters: ['@'],
      getSuggestions,
      applyCompletion,
      shouldTriggerFileCompletion,
    },
    getSuggestions,
    applyCompletion,
    shouldTriggerFileCompletion,
  };
}

describe('transformSkillAutocompleteItems', () => {
  it('filters disabled skills, orders groups skills-first, and tags descriptions', () => {
    const presentation: SkillPresentation = { order: 'skills', disabledSkills: ['hidden'] };
    const result = transformSkillAutocompleteItems(baseItems, presentation);

    expect(result).toEqual([
      { value: 'skill:grill-me', label: 'skill:grill-me', description: 'Skill — Grill me' },
      { value: 'skill:notes', label: 'skill:notes', description: 'Skill — Take notes' },
      { value: 'model', label: 'model', description: 'Command — Select a model' },
      { value: 'deploy', label: 'deploy', description: 'Command — Deploy app' },
      { value: 'status', label: 'status', description: 'Command' },
    ]);
  });

  it('orders commands first while preserving base order within each group', () => {
    const presentation: SkillPresentation = { order: 'commands', disabledSkills: [] };
    const result = transformSkillAutocompleteItems(baseItems, presentation);

    expect(result.map((item) => item.value)).toEqual([
      'model',
      'deploy',
      'status',
      'skill:grill-me',
      'skill:hidden',
      'skill:notes',
    ]);
  });
});

describe('createSkillAutocompleteProvider', () => {
  it('transforms slash-command suggestions and preserves value, label, and prefix', async () => {
    const base = providerWith({ items: [...baseItems], prefix: '/gr' });
    const current: SkillPresentation = { order: 'skills', disabledSkills: ['hidden'] };
    const wrapper = createSkillAutocompleteProvider(base.provider, {
      readPresentation: () => current,
    });

    const result = await wrapper.getSuggestions(['/gr'], 0, 3, { signal });
    expect(base.getSuggestions).toHaveBeenCalledWith(['/gr'], 0, 3, { signal });
    expect(result?.prefix).toBe('/gr');
    expect(result?.items.map((item) => item.value)).toEqual([
      'skill:grill-me',
      'skill:notes',
      'model',
      'deploy',
      'status',
    ]);
    expect(result?.items[0]).toEqual({
      value: 'skill:grill-me',
      label: 'skill:grill-me',
      description: 'Skill — Grill me',
    });
  });

  it('returns null when the base provider has no suggestions', async () => {
    const base = providerWith(null);
    const wrapper = createSkillAutocompleteProvider(base.provider, {
      readPresentation: () => ({ order: 'skills', disabledSkills: [] }),
    });

    await expect(wrapper.getSuggestions(['/zz'], 0, 3, { signal })).resolves.toBeNull();
  });

  it('leaves argument completions untouched', async () => {
    const argumentResult = {
      items: [{ value: 'openai/gpt-5', label: 'gpt-5', description: 'openai' }],
      prefix: 'open',
    };
    const base = providerWith(argumentResult);
    const wrapper = createSkillAutocompleteProvider(base.provider, {
      readPresentation: () => ({ order: 'commands', disabledSkills: [] }),
    });

    const result = await wrapper.getSuggestions(['/model open'], 0, 11, { signal });
    expect(result).toBe(argumentResult);
  });

  it('leaves path and @ completions and forced file completion untouched', async () => {
    const pathResult = {
      items: [{ value: 'src/index.ts', label: 'src/index.ts' }],
      prefix: '@src',
    };
    const base = providerWith(pathResult);
    const wrapper = createSkillAutocompleteProvider(base.provider, {
      readPresentation: () => ({ order: 'commands', disabledSkills: ['hidden'] }),
    });

    expect(await wrapper.getSuggestions(['@src'], 0, 4, { signal })).toBe(pathResult);

    const forcedResult = {
      items: [{ value: 'src/app.ts', label: 'src/app.ts' }],
      prefix: '/sr',
    };
    const forcedBase = providerWith(forcedResult);
    const forcedWrapper = createSkillAutocompleteProvider(forcedBase.provider, {
      readPresentation: () => ({ order: 'commands', disabledSkills: ['hidden'] }),
    });
    expect(await forcedWrapper.getSuggestions(['/sr'], 0, 3, { signal, force: true })).toBe(
      forcedResult,
    );
  });

  it('delegates applyCompletion, trigger characters, and file-completion triggers', () => {
    const base = providerWith(null);
    const wrapper = createSkillAutocompleteProvider(base.provider, {
      readPresentation: () => ({ order: 'skills', disabledSkills: [] }),
    });

    const item = { value: 'skill:grill-me', label: 'skill:grill-me' };
    expect(wrapper.applyCompletion(['/gr'], 0, 3, item, '/gr')).toEqual({
      lines: ['/skill:grill-me '],
      cursorLine: 0,
      cursorCol: 16,
    });
    expect(base.applyCompletion).toHaveBeenCalledWith(['/gr'], 0, 3, item, '/gr');
    expect(wrapper.triggerCharacters).toEqual(['@']);
    expect(wrapper.shouldTriggerFileCompletion?.(['/gr'], 0, 3)).toBe(true);
    expect(base.shouldTriggerFileCompletion).toHaveBeenCalledWith(['/gr'], 0, 3);
  });

  it('reads live presentation changes on the next suggestion query', async () => {
    const base = providerWith({ items: [...baseItems], prefix: '/gr' });
    let current: SkillPresentation = { order: 'skills', disabledSkills: [] };
    const wrapper = createSkillAutocompleteProvider(base.provider, {
      readPresentation: () => current,
    });

    const first = await wrapper.getSuggestions(['/gr'], 0, 3, { signal });
    expect(first?.items.map((item) => item.value)).toEqual([
      'skill:grill-me',
      'skill:hidden',
      'skill:notes',
      'model',
      'deploy',
      'status',
    ]);

    current = { order: 'commands', disabledSkills: ['grill-me', 'notes'] };
    const second = await wrapper.getSuggestions(['/gr'], 0, 3, { signal });
    expect(second?.items.map((item) => item.value)).toEqual([
      'model',
      'deploy',
      'status',
      'skill:hidden',
    ]);
  });
});

describe('createSkillAutocompleteExtension', () => {
  it('registers one wrapper on session_start and skips duplicate registrations', async () => {
    const fake = createFakeExtensionApi();
    const factories: ((current: AutocompleteProvider) => AutocompleteProvider)[] = [];
    const ctx = {
      ui: {
        addAutocompleteProvider: (
          factory: (current: AutocompleteProvider) => AutocompleteProvider,
        ) => {
          factories.push(factory);
        },
      },
    };
    await createSkillAutocompleteExtension({
      readPresentation: () => ({ order: 'skills', disabledSkills: [] }),
    })(fake.api);

    await fake.startHandler?.({ type: 'session_start', reason: 'startup' }, ctx);
    await fake.startHandler?.({ type: 'session_start', reason: 'reload' }, ctx);
    expect(factories).toHaveLength(1);
  });

  it('does not register when the UI has no addAutocompleteProvider', async () => {
    const fake = createFakeExtensionApi();
    await createSkillAutocompleteExtension({
      readPresentation: () => ({ order: 'skills', disabledSkills: [] }),
    })(fake.api);

    await expect(
      Promise.resolve(fake.startHandler?.({ type: 'session_start', reason: 'startup' }, {})),
    ).resolves.toBeUndefined();
  });
});
