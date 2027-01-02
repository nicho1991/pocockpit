import type { ExtensionAPI, ExtensionFactory } from '@earendil-works/pi-coding-agent';
import type { AutocompleteItem, AutocompleteProvider } from '@earendil-works/pi-tui';

import { slashItemTag } from '../shared/skills';
import type { SkillPresentation } from '../shared/skills';

export interface SkillAutocompleteOptions {
  readonly readPresentation: () => SkillPresentation;
}

const SOURCE_TAG_PREFIX = /^\[[^\]]*\]\s*/u;

function isSlashSelectionContext(
  lines: readonly string[],
  cursorLine: number,
  cursorCol: number,
  force: boolean | undefined,
): boolean {
  if (force === true) {
    return false;
  }
  const textBeforeCursor = (lines[cursorLine] ?? '').slice(0, cursorCol);
  const trimmed = textBeforeCursor.trimStart();
  if (!trimmed.startsWith('/')) {
    return false;
  }
  return !/\s/u.test(trimmed);
}

function itemSkillName(item: AutocompleteItem): string | null {
  if (item.value.startsWith('skill:')) {
    return item.value.slice('skill:'.length);
  }
  if (item.label.startsWith('skill:')) {
    return item.label.slice('skill:'.length);
  }
  return null;
}

function taggedDescription(skill: boolean, description: string | undefined): string {
  const stripped = description?.replace(SOURCE_TAG_PREFIX, '');
  return slashItemTag(skill ? 'skill' : 'command', stripped);
}

export function transformSkillAutocompleteItems(
  items: readonly AutocompleteItem[],
  presentation: SkillPresentation,
): AutocompleteItem[] {
  const disabled = new Set(presentation.disabledSkills);
  const skills: AutocompleteItem[] = [];
  const commands: AutocompleteItem[] = [];
  for (const item of items) {
    const skillName = itemSkillName(item);
    const skill = skillName !== null;
    if (skill && disabled.has(skillName)) {
      continue;
    }
    const transformed: AutocompleteItem = {
      ...item,
      description: taggedDescription(skill, item.description),
    };
    (skill ? skills : commands).push(transformed);
  }
  return presentation.order === 'commands' ? [...commands, ...skills] : [...skills, ...commands];
}

export function createSkillAutocompleteProvider(
  current: AutocompleteProvider,
  options: SkillAutocompleteOptions,
): AutocompleteProvider {
  return {
    ...(current.triggerCharacters !== undefined
      ? { triggerCharacters: [...current.triggerCharacters] }
      : {}),
    async getSuggestions(lines, cursorLine, cursorCol, suggestionsOptions) {
      const result = await current.getSuggestions(lines, cursorLine, cursorCol, suggestionsOptions);
      if (
        result === null ||
        !isSlashSelectionContext(lines, cursorLine, cursorCol, suggestionsOptions.force)
      ) {
        return result;
      }
      return {
        items: transformSkillAutocompleteItems(result.items, options.readPresentation()),
        prefix: result.prefix,
      };
    },
    applyCompletion(lines, cursorLine, cursorCol, item, prefix) {
      return current.applyCompletion(lines, cursorLine, cursorCol, item, prefix);
    },
    ...(current.shouldTriggerFileCompletion !== undefined
      ? {
          shouldTriggerFileCompletion(lines: string[], cursorLine: number, cursorCol: number) {
            return current.shouldTriggerFileCompletion?.(lines, cursorLine, cursorCol) ?? false;
          },
        }
      : {}),
  };
}

export function createSkillAutocompleteExtension(
  options: SkillAutocompleteOptions,
): ExtensionFactory {
  return function skillAutocompleteExtension(pi: ExtensionAPI): void {
    let registered = false;
    pi.on('session_start', (_event, ctx) => {
      if (registered) {
        return;
      }
      const addAutocompleteProvider = (
        ctx.ui as { readonly addAutocompleteProvider?: unknown } | undefined
      )?.addAutocompleteProvider;
      if (typeof addAutocompleteProvider !== 'function') {
        return;
      }
      registered = true;
      addAutocompleteProvider.call(ctx.ui, (current: AutocompleteProvider) =>
        createSkillAutocompleteProvider(current, options),
      );
    });
  };
}
