import { SKILLS_SETTINGS_COPY, orderSections, slashEmptyStateLabel } from './skills';
import type { CommandType, SkillOrder, SkillSectionId } from './skills';

export type DraftCommandKind = 'skill' | 'command';

export interface DraftCommand {
  readonly name: string;
  readonly description?: string;
  readonly argumentHint?: string;
  readonly kind?: DraftCommandKind;
  readonly commandType?: CommandType;
}

export const EMPTY_DRAFT_COMMANDS: readonly DraftCommand[] = [];

export interface SlashCommandQuery {
  readonly query: string;
  readonly start: number;
  readonly end: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

export function parseDraftCommand(value: unknown): DraftCommand | null {
  if (!isRecord(value)) {
    return null;
  }
  const name = value['name'];
  if (!isNonEmptyString(name)) {
    return null;
  }
  const description = value['description'];
  const argumentHint = value['argumentHint'];
  if (description !== undefined && typeof description !== 'string') {
    return null;
  }
  if (argumentHint !== undefined && typeof argumentHint !== 'string') {
    return null;
  }
  const kind = value['kind'];
  const commandType = value['commandType'];
  return {
    name,
    ...(description !== undefined ? { description } : {}),
    ...(argumentHint !== undefined ? { argumentHint } : {}),
    ...(kind === 'skill' || kind === 'command' ? { kind } : {}),
    ...(commandType === 'builtin' || commandType === 'extension' || commandType === 'prompt'
      ? { commandType }
      : {}),
  };
}

export function parseDraftCommands(value: unknown): readonly DraftCommand[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const commands: DraftCommand[] = [];
  for (const entry of value) {
    const command = parseDraftCommand(entry);
    if (command === null) {
      return null;
    }
    commands.push(command);
  }
  return commands;
}

export function detectSlashCommandQuery(prompt: string): SlashCommandQuery | null {
  const match = /^(\s*)\/(\S*)$/.exec(prompt);
  if (match === null) {
    return null;
  }
  const leading = match[1] ?? '';
  return {
    query: match[2] ?? '',
    start: leading.length,
    end: prompt.length,
  };
}

function skillBareName(name: string): string {
  return name.startsWith('skill:') ? name.slice('skill:'.length) : name;
}

function scorePositions(textLower: string, positions: readonly number[]): number {
  let score = 0;
  let lastMatchIndex = -1;
  let consecutiveMatches = 0;
  for (const index of positions) {
    if (lastMatchIndex === index - 1) {
      consecutiveMatches += 1;
      score -= consecutiveMatches * 5;
    } else {
      consecutiveMatches = 0;
      if (lastMatchIndex >= 0) {
        score += (index - lastMatchIndex - 1) * 2;
      }
    }
    if (index === 0 || /[\s\-_./:]/.test(textLower[index - 1] ?? '')) {
      score -= 10;
    }
    score += index * 0.1;
    lastMatchIndex = index;
  }
  return score;
}

function matchFuzzyQuery(
  normalizedQuery: string,
  textLower: string,
): { readonly matches: boolean; readonly score: number } {
  if (normalizedQuery.length === 0) {
    return { matches: true, score: 0 };
  }
  if (normalizedQuery.length > textLower.length) {
    return { matches: false, score: 0 };
  }
  const positions: number[] = [];
  let lastMatchIndex = -1;
  for (const character of normalizedQuery) {
    const index = textLower.indexOf(character, lastMatchIndex + 1);
    if (index === -1) {
      return { matches: false, score: 0 };
    }
    positions.push(index);
    lastMatchIndex = index;
  }
  let score = scorePositions(textLower, positions);
  for (
    let start = textLower.indexOf(normalizedQuery);
    start !== -1;
    start = textLower.indexOf(normalizedQuery, start + 1)
  ) {
    for (let offset = 0; offset < positions.length; offset += 1) {
      positions[offset] = start + offset;
    }
    score = Math.min(score, scorePositions(textLower, positions));
  }
  if (normalizedQuery === textLower) {
    score -= 100;
  }
  return { matches: true, score };
}

function fuzzyMatch(
  query: string,
  text: string,
): { readonly matches: boolean; readonly score: number } {
  const queryLower = query.toLowerCase();
  const textLower = text.toLowerCase();
  const primary = matchFuzzyQuery(queryLower, textLower);
  if (primary.matches) {
    return primary;
  }
  const alphaNumeric = /^(?<letters>[a-z]+)(?<digits>[0-9]+)$/.exec(queryLower);
  const numericAlpha = /^(?<digits>[0-9]+)(?<letters>[a-z]+)$/.exec(queryLower);
  const swapped = alphaNumeric
    ? `${alphaNumeric.groups?.['digits'] ?? ''}${alphaNumeric.groups?.['letters'] ?? ''}`
    : numericAlpha
      ? `${numericAlpha.groups?.['letters'] ?? ''}${numericAlpha.groups?.['digits'] ?? ''}`
      : '';
  if (swapped.length === 0) {
    return primary;
  }
  const swappedMatch = matchFuzzyQuery(swapped, textLower);
  return swappedMatch.matches ? { matches: true, score: swappedMatch.score + 5 } : primary;
}

function fuzzyFilterCommands(
  commands: readonly DraftCommand[],
  query: string,
  getText: (command: DraftCommand) => string,
): DraftCommand[] {
  const trimmed = query.trim();
  if (trimmed.length === 0) {
    return [...commands];
  }
  const tokens = trimmed.split(/[\s/]+/u).filter((token) => token.length > 0);
  if (tokens.length === 0) {
    return [...commands];
  }
  const scored: {
    readonly command: DraftCommand;
    readonly score: number;
    readonly order: number;
  }[] = [];
  commands.forEach((command, order) => {
    const text = getText(command);
    let total = 0;
    for (const token of tokens) {
      const match = fuzzyMatch(token, text);
      if (!match.matches) {
        return;
      }
      total += match.score;
    }
    scored.push({ command, score: total, order });
  });
  scored.sort((left, right) => left.score - right.score || left.order - right.order);
  return scored.map((entry) => entry.command);
}

export function filterDraftCommands(
  commands: readonly DraftCommand[],
  query: string,
): DraftCommand[] {
  const trimmed = query.trim();
  if (trimmed.length === 0) {
    return [...commands];
  }
  const bareMatches = fuzzyFilterCommands(commands, trimmed, (command) =>
    skillBareName(command.name),
  );
  const bareMatchSet = new Set(bareMatches);
  const fullSkillMatches = fuzzyFilterCommands(
    commands.filter((command) => command.name.startsWith('skill:') && !bareMatchSet.has(command)),
    trimmed,
    (command) => command.name,
  );
  return [...bareMatches, ...fullSkillMatches];
}

export interface DraftSlashGroup {
  readonly section: SkillSectionId;
  readonly label: 'Skills' | 'Commands';
  readonly commands: readonly DraftCommand[];
}

export interface DraftSlashMenuOptions {
  readonly order: SkillOrder;
  readonly disabledSkills: readonly string[];
}

export interface DraftSlashMenuModel {
  readonly matches: readonly DraftCommand[];
  readonly groups: readonly DraftSlashGroup[];
  readonly emptyLabel: string | null;
}

function draftCommandSection(command: DraftCommand): SkillSectionId {
  if (command.kind === 'skill') {
    return 'skills';
  }
  if (command.kind === 'command') {
    return 'commands';
  }
  return command.name.startsWith('skill:') ? 'skills' : 'commands';
}

export function filterDraftCommandsForMenu(
  commands: readonly DraftCommand[],
  query: string,
  options: DraftSlashMenuOptions,
): DraftSlashMenuModel {
  const disabled = new Set(options.disabledSkills);
  const catalog = commands.filter(
    (command) =>
      draftCommandSection(command) !== 'skills' || !disabled.has(skillBareName(command.name)),
  );
  const matches = filterDraftCommands(catalog, query);
  const skillMatches = matches.filter((command) => draftCommandSection(command) === 'skills');
  const commandMatches = matches.filter((command) => draftCommandSection(command) === 'commands');
  const groups = orderSections<DraftSlashGroup>(
    [
      {
        section: 'skills',
        label: SKILLS_SETTINGS_COPY.skillsLabel,
        commands: skillMatches,
      },
      {
        section: 'commands',
        label: SKILLS_SETTINGS_COPY.commandsLabel,
        commands: commandMatches,
      },
    ],
    options.order,
  ).filter((group) => group.commands.length > 0);
  const flatMatches = groups.flatMap((group) => group.commands);
  const hasSkills = catalog.some((command) => draftCommandSection(command) === 'skills');
  const hasCommands = catalog.some((command) => draftCommandSection(command) === 'commands');
  return {
    matches: flatMatches,
    groups,
    emptyLabel: flatMatches.length === 0 ? slashEmptyStateLabel(hasSkills, hasCommands) : null,
  };
}

export function completeDraftCommand(prompt: string, command: DraftCommand): string {
  const query = detectSlashCommandQuery(prompt);
  if (query === null) {
    return prompt;
  }
  return `${prompt.slice(0, query.start)}/${command.name} `;
}

const SLASH_COMMAND_ALIAS_PATTERN = /^(\s*)\/(\S+)(?=\s|$)/u;

export function normalizeDraftCommandAlias(
  prompt: string,
  commands: readonly DraftCommand[],
): string {
  const match = SLASH_COMMAND_ALIAS_PATTERN.exec(prompt);
  if (match === null) {
    return prompt;
  }
  const token = match[2] ?? '';
  if (token.length === 0 || commands.some((command) => command.name === token)) {
    return prompt;
  }
  const skillName = `skill:${token}`;
  if (!commands.some((command) => command.name === skillName)) {
    return prompt;
  }
  return `${match[1] ?? ''}/${skillName}${prompt.slice(match[0].length)}`;
}

export interface DraftSendPromptInput {
  readonly prompt: string;
  readonly commands: readonly DraftCommand[];
  readonly loading: boolean;
  readonly dismissed: boolean;
  readonly selectedIndex: number;
  readonly matches?: readonly DraftCommand[];
}

export interface DraftSendPromptResolution {
  readonly prompt: string;
  readonly completed: boolean;
}

export function resolveDraftSendPrompt(input: DraftSendPromptInput): DraftSendPromptResolution {
  const query = detectSlashCommandQuery(input.prompt);
  if (query === null || input.loading || input.dismissed) {
    return { prompt: input.prompt, completed: false };
  }
  const matches = input.matches ?? filterDraftCommands(input.commands, query.query);
  if (matches.length === 0) {
    return { prompt: input.prompt, completed: false };
  }
  const index = Math.min(Math.max(input.selectedIndex, 0), matches.length - 1);
  const chosen = matches[index];
  if (chosen === undefined) {
    return { prompt: input.prompt, completed: false };
  }
  return { prompt: completeDraftCommand(input.prompt, chosen).trim(), completed: true };
}

export type DraftPreparationChange = 'input' | 'directory' | 'skills';
export type DraftPreparationAction = 'none' | 'prepare' | 'cancel';

export interface DraftPreparationContext {
  readonly directory: string | null;
  readonly prompt: string;
  readonly preparedDirectory: string | null;
  readonly preparedStatus: 'idle' | 'loading' | 'ready';
}

export function resolveDraftPreparation(
  context: DraftPreparationContext,
  change: DraftPreparationChange,
): DraftPreparationAction {
  const slashActive =
    context.directory !== null && detectSlashCommandQuery(context.prompt) !== null;
  if (change === 'skills') {
    return slashActive ? 'prepare' : 'none';
  }
  if (slashActive) {
    return context.preparedDirectory === context.directory ? 'none' : 'prepare';
  }
  if (
    change === 'directory' &&
    (context.preparedDirectory !== null || context.preparedStatus !== 'idle')
  ) {
    return 'cancel';
  }
  return 'none';
}
