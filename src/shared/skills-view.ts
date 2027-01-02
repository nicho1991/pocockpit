import {
  SKILLS_SETTINGS_COPY,
  buildInvocationTooltip,
  commandMatchesQuery,
  commandTypeLabel,
  invocationTotal,
  skillMatchesQuery,
  skillSourceLabel,
  windowPrimaryLabel,
  windowSecondaryLabel,
} from './skills';
import type {
  CommandEntry,
  CommandType,
  SkillEntry,
  SkillInvocationCounts,
  SkillOrder,
  SkillPreferences,
  SkillSectionId,
  SkillWindowKey,
} from './skills';

export interface SkillsViewInput {
  readonly skills: readonly SkillEntry[];
  readonly commands: readonly CommandEntry[];
  readonly preferences: SkillPreferences;
  readonly counts: Readonly<Record<string, SkillInvocationCounts>>;
  readonly filter: string;
}

export interface SkillMetricView {
  readonly count: number;
  readonly label: string;
  readonly secondary: string;
  readonly tooltip: string;
}

export interface SkillRowView {
  readonly name: string;
  readonly description: string;
  readonly sourceLabel: string;
  readonly off: boolean;
  readonly metric: SkillMetricView;
}

export interface CommandRowView {
  readonly name: string;
  readonly slashName: string;
  readonly description: string;
  readonly argumentHint: string | null;
  readonly commandType: CommandType;
  readonly typeBadge: string;
  readonly readOnly: true;
}

export interface SkillsSectionView {
  readonly id: SkillSectionId;
  readonly title: string;
  readonly count: number;
  readonly readOnly: boolean;
  readonly emptyState: string | null;
  readonly skills: readonly SkillRowView[];
  readonly commands: readonly CommandRowView[];
}

export interface SkillsControlOption<Value extends string> {
  readonly value: Value;
  readonly label: string;
  readonly active: boolean;
}

export interface SkillsControlView<Value extends string> {
  readonly label: string;
  readonly groupLabel: string;
  readonly options: readonly SkillsControlOption<Value>[];
}

export interface SkillsView {
  readonly intro: string;
  readonly filter: string;
  readonly filterPlaceholder: string;
  readonly filterLabel: string;
  readonly order: SkillOrder;
  readonly window: SkillWindowKey;
  readonly orderControl: SkillsControlView<SkillOrder>;
  readonly windowControl: SkillsControlView<SkillWindowKey>;
  readonly summary: string;
  readonly readOnlyLabel: string;
  readonly sections: readonly SkillsSectionView[];
}

const ZERO_COUNTS: SkillInvocationCounts = {
  last30: { explicit: 0, agentLoaded: 0 },
  allTime: { explicit: 0, agentLoaded: 0 },
};

function countsFor(
  counts: Readonly<Record<string, SkillInvocationCounts>>,
  name: string,
): SkillInvocationCounts {
  return counts[name] ?? ZERO_COUNTS;
}

function buildSkillRow(
  skill: SkillEntry,
  preferences: SkillPreferences,
  counts: Readonly<Record<string, SkillInvocationCounts>>,
): SkillRowView {
  const skillCounts = countsFor(counts, skill.name);
  const activeKey: 'last30' | 'allTime' = preferences.window === 'all' ? 'allTime' : 'last30';
  const otherKey: 'last30' | 'allTime' = activeKey === 'allTime' ? 'last30' : 'allTime';
  const otherWindow: SkillWindowKey = preferences.window === 'all' ? '30d' : 'all';
  return {
    name: skill.name,
    description: skill.description,
    sourceLabel: skillSourceLabel(skill),
    off: preferences.disabledSkills.includes(skill.name),
    metric: {
      count: invocationTotal(skillCounts[activeKey]),
      label: windowPrimaryLabel(preferences.window),
      secondary: windowSecondaryLabel(invocationTotal(skillCounts[otherKey]), otherWindow),
      tooltip: buildInvocationTooltip(preferences.window, skillCounts),
    },
  };
}

function buildCommandRow(command: CommandEntry): CommandRowView {
  return {
    name: command.name,
    slashName: `/${command.name}`,
    description: command.description ?? '',
    argumentHint:
      typeof command.argumentHint === 'string' && command.argumentHint.length > 0
        ? command.argumentHint
        : null,
    commandType: command.commandType,
    typeBadge: commandTypeLabel(command.commandType),
    readOnly: true,
  };
}

export function buildSkillsView(input: SkillsViewInput): SkillsView {
  const filter = input.filter;
  const filteredSkills = input.skills.filter((skill) => skillMatchesQuery(skill, filter));
  const filteredCommands = input.commands.filter((command) => commandMatchesQuery(command, filter));
  const skillRows = filteredSkills.map((skill) =>
    buildSkillRow(skill, input.preferences, input.counts),
  );
  const commandRows = filteredCommands.map(buildCommandRow);
  const filtered = filter.trim().length > 0;
  const summary = filtered
    ? `${String(filteredSkills.length)} of ${String(input.skills.length)} skills · ${String(filteredCommands.length)} of ${String(input.commands.length)} commands`
    : `${String(input.skills.length)} skills · ${String(input.commands.length)} commands`;

  const skillsSection: SkillsSectionView = {
    id: 'skills',
    title: SKILLS_SETTINGS_COPY.skillsLabel,
    count: skillRows.length,
    readOnly: false,
    emptyState: skillRows.length === 0 ? SKILLS_SETTINGS_COPY.emptySkills : null,
    skills: skillRows,
    commands: [],
  };
  const commandsSection: SkillsSectionView = {
    id: 'commands',
    title: SKILLS_SETTINGS_COPY.commandsLabel,
    count: commandRows.length,
    readOnly: true,
    emptyState: commandRows.length === 0 ? SKILLS_SETTINGS_COPY.emptyCommands : null,
    skills: [],
    commands: commandRows,
  };

  return {
    intro: SKILLS_SETTINGS_COPY.intro,
    filter,
    filterPlaceholder: SKILLS_SETTINGS_COPY.filterPlaceholder,
    filterLabel: SKILLS_SETTINGS_COPY.filterLabel,
    order: input.preferences.order,
    window: input.preferences.window,
    orderControl: {
      label: SKILLS_SETTINGS_COPY.orderLabel,
      groupLabel: SKILLS_SETTINGS_COPY.orderGroupLabel,
      options: [
        {
          value: 'skills',
          label: SKILLS_SETTINGS_COPY.skillsLabel,
          active: input.preferences.order === 'skills',
        },
        {
          value: 'commands',
          label: SKILLS_SETTINGS_COPY.commandsLabel,
          active: input.preferences.order === 'commands',
        },
      ],
    },
    windowControl: {
      label: SKILLS_SETTINGS_COPY.windowLabel,
      groupLabel: SKILLS_SETTINGS_COPY.windowGroupLabel,
      options: [
        {
          value: '30d',
          label: SKILLS_SETTINGS_COPY.last30,
          active: input.preferences.window === '30d',
        },
        {
          value: 'all',
          label: SKILLS_SETTINGS_COPY.allTime,
          active: input.preferences.window === 'all',
        },
      ],
    },
    summary,
    readOnlyLabel: SKILLS_SETTINGS_COPY.readOnly,
    sections:
      input.preferences.order === 'commands'
        ? [commandsSection, skillsSection]
        : [skillsSection, commandsSection],
  };
}
