export type SkillOrder = 'skills' | 'commands';
export type SkillWindowKey = '30d' | 'all';
export type SkillSourceKind = 'user' | 'project';
export type CommandType = 'builtin' | 'extension' | 'prompt';
export type SkillSectionId = 'skills' | 'commands';

export interface SkillEntry {
  readonly name: string;
  readonly description: string;
  readonly filePath: string;
  readonly baseDir: string;
  readonly sourceKind: SkillSourceKind;
  readonly projectName?: string;
  readonly projectDirectory?: string;
  readonly disableModelInvocation?: boolean;
}

export interface SkillDiscoveryRoot {
  readonly sourceKind: SkillSourceKind;
  readonly projectName?: string;
  readonly projectDirectory?: string;
  readonly skills: readonly SkillEntry[];
}

export interface CommandEntry {
  readonly name: string;
  readonly description?: string;
  readonly argumentHint?: string;
  readonly commandType: CommandType;
}

export interface InvocationCounts {
  readonly explicit: number;
  readonly agentLoaded: number;
}

export interface SkillInvocationCounts {
  readonly last30: InvocationCounts;
  readonly allTime: InvocationCounts;
}

export interface SkillPreferences {
  readonly order: SkillOrder;
  readonly window: SkillWindowKey;
  readonly disabledSkills: readonly string[];
}

export interface SkillPresentation {
  readonly order: SkillOrder;
  readonly disabledSkills: readonly string[];
}

export type SkillsPreferencesUpdate =
  | { readonly type: 'order'; readonly order: SkillOrder }
  | { readonly type: 'window'; readonly window: SkillWindowKey }
  | { readonly type: 'toggle'; readonly name: string; readonly enabled: boolean }
  | { readonly type: 'disabled-skills'; readonly disabledSkills: readonly string[] };

export const SKILLS_SETTINGS_COPY = {
  intro:
    'Turning a skill off hides it globally by name from new Drafts and Sessions; already-running Sessions keep the skills they loaded.',
  filterPlaceholder: 'Filter skills and commands…',
  filterLabel: 'Filter skills and commands',
  orderLabel: 'Show first',
  orderGroupLabel: 'Order of Skills and Commands',
  skillsLabel: 'Skills',
  commandsLabel: 'Commands',
  windowLabel: 'Invocations',
  windowGroupLabel: 'Invocation time window',
  last30: 'Last 30 days',
  allTime: 'All time',
  readOnly: 'Read-only',
  emptySkills: 'No matching skills',
  emptyCommands: 'No matching commands',
  emptyBoth: 'No matching commands or skills',
  terminalCommandTag: 'Command — ',
  terminalSkillTag: 'Skill — ',
} as const;

export function defaultSkillPreferences(): SkillPreferences {
  return { order: 'skills', window: '30d', disabledSkills: [] };
}

export function defaultSkillPresentation(): SkillPresentation {
  return { order: 'skills', disabledSkills: [] };
}

export function normalizeSkillPresentation(value: unknown): SkillPresentation {
  const record =
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const order = record['order'] === 'commands' ? 'commands' : 'skills';
  return { order, disabledSkills: normalizeDisabledSkills(record['disabledSkills']) };
}

function normalizeDisabledSkills(value: unknown): readonly string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const names: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== 'string') {
      continue;
    }
    const name = entry.trim();
    if (name.length === 0 || seen.has(name)) {
      continue;
    }
    seen.add(name);
    names.push(name);
  }
  return names;
}

export function normalizeSkillPreferences(value: unknown): SkillPreferences {
  const record =
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const order = record['order'] === 'commands' ? 'commands' : 'skills';
  const window = record['window'] === 'all' ? 'all' : '30d';
  return { order, window, disabledSkills: normalizeDisabledSkills(record['disabledSkills']) };
}

function basename(directory: string | undefined): string | null {
  if (typeof directory !== 'string') {
    return null;
  }
  const segments = directory
    .replace(/\\/gu, '/')
    .split('/')
    .filter((segment) => segment.length > 0 && segment !== '.');
  return segments.at(-1) ?? null;
}

export function skillSourceLabel(skill: {
  readonly sourceKind?: SkillSourceKind;
  readonly projectName?: string;
  readonly projectDirectory?: string;
}): string {
  if (skill.sourceKind !== 'project') {
    return 'User';
  }
  const projectName = typeof skill.projectName === 'string' ? skill.projectName.trim() : '';
  const label = projectName.length > 0 ? projectName : basename(skill.projectDirectory);
  return label === null || label.length === 0 ? 'Project' : `Project · ${label}`;
}

function normalizedDirectory(root: SkillDiscoveryRoot): string {
  return (root.projectDirectory ?? '').replace(/\\/gu, '/').replace(/\/+$/u, '').trim();
}

function orderedRoots(roots: readonly SkillDiscoveryRoot[]): readonly SkillDiscoveryRoot[] {
  const userRoots = roots.filter((root) => root.sourceKind !== 'project');
  const projectRoots = roots
    .filter((root) => root.sourceKind === 'project')
    .map((root) => ({ root, key: normalizedDirectory(root) }))
    .sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0))
    .map((entry) => entry.root);
  return [...userRoots, ...projectRoots];
}

export function mergeDiscoveredSkills(roots: readonly SkillDiscoveryRoot[]): readonly SkillEntry[] {
  const merged: SkillEntry[] = [];
  const seen = new Set<string>();
  for (const root of orderedRoots(roots)) {
    for (const skill of root.skills) {
      const name = skill.name.trim();
      if (name.length === 0 || seen.has(name)) {
        continue;
      }
      seen.add(name);
      const projectName = root.projectName ?? skill.projectName;
      const projectDirectory = root.projectDirectory ?? skill.projectDirectory;
      merged.push({
        ...skill,
        name,
        sourceKind: root.sourceKind,
        ...(root.sourceKind === 'project' && projectName !== undefined ? { projectName } : {}),
        ...(root.sourceKind === 'project' && projectDirectory !== undefined
          ? { projectDirectory }
          : {}),
      });
    }
  }
  return merged;
}

export function filterVisibleSkills(
  skills: readonly SkillEntry[],
  disabledSkills: ReadonlySet<string>,
): readonly SkillEntry[] {
  return skills.filter((skill) => !disabledSkills.has(skill.name));
}

export function orderSections<T extends { readonly section: SkillSectionId }>(
  items: readonly T[],
  order: SkillOrder,
): readonly T[] {
  const first: SkillSectionId = order === 'commands' ? 'commands' : 'skills';
  const second: SkillSectionId = first === 'skills' ? 'commands' : 'skills';
  return [
    ...items.filter((item) => item.section === first),
    ...items.filter((item) => item.section === second),
  ];
}

function matchesNeedle(haystacks: readonly (string | undefined)[], query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) {
    return true;
  }
  return haystacks.some(
    (value) => typeof value === 'string' && value.toLowerCase().includes(needle),
  );
}

export function skillMatchesQuery(
  skill: Pick<SkillEntry, 'name' | 'description'>,
  query: string,
): boolean {
  return matchesNeedle([skill.name, skill.description], query);
}

export function commandMatchesQuery(
  command: Pick<CommandEntry, 'name' | 'description' | 'argumentHint'>,
  query: string,
): boolean {
  return matchesNeedle([command.name, command.description, command.argumentHint], query);
}

const COMMAND_TYPE_LABELS: Readonly<Record<CommandType, string>> = {
  builtin: 'Built-in',
  extension: 'Extension',
  prompt: 'Prompt template',
};

export function commandTypeLabel(commandType: CommandType): string {
  return COMMAND_TYPE_LABELS[commandType];
}

export function windowPrimaryLabel(windowKey: SkillWindowKey): string {
  return windowKey === 'all' ? 'all time' : 'last 30 days';
}

export function windowSecondaryLabel(total: number, otherWindow: SkillWindowKey): string {
  return `${String(total)} ${otherWindow === 'all' ? 'all time' : 'last 30d'}`;
}

export function formatCompositionLabel(counts: InvocationCounts): string {
  return `${String(counts.explicit)} explicit · ${String(counts.agentLoaded)} agent-loaded`;
}

export function invocationTotal(counts: InvocationCounts): number {
  return counts.explicit + counts.agentLoaded;
}

export function buildInvocationTooltip(
  activeWindow: SkillWindowKey,
  counts: SkillInvocationCounts,
): string {
  const otherWindow: SkillWindowKey = activeWindow === 'all' ? '30d' : 'all';
  const activeLabel = activeWindow === 'all' ? 'all time' : 'in the last 30 days';
  const otherLabel = otherWindow === 'all' ? 'all time' : 'last 30 days';
  const active = counts[activeWindow === 'all' ? 'allTime' : 'last30'];
  const other = counts[otherWindow === 'all' ? 'allTime' : 'last30'];
  return (
    `${String(invocationTotal(active))} invocations in Pocockpit sessions ${activeLabel}` +
    ` · ${formatCompositionLabel(active)}` +
    ` · ${String(invocationTotal(other))} ${otherLabel} (${formatCompositionLabel(other)})`
  );
}

export function slashItemTag(
  section: 'skill' | 'command',
  description: string | undefined,
): string {
  const label = section === 'skill' ? 'Skill' : 'Command';
  const text = typeof description === 'string' ? description.trim() : '';
  return text.length === 0 ? label : `${label} — ${text}`;
}

export function slashEmptyStateLabel(hasSkills: boolean, hasCommands: boolean): string {
  if (hasSkills && !hasCommands) {
    return SKILLS_SETTINGS_COPY.emptySkills;
  }
  if (hasCommands && !hasSkills) {
    return SKILLS_SETTINGS_COPY.emptyCommands;
  }
  return SKILLS_SETTINGS_COPY.emptyBoth;
}
