import { describe, expect, it } from 'vitest';
import { buildSkillsView } from '../src/shared/skills-view';
import type {
  CommandEntry,
  SkillEntry,
  SkillInvocationCounts,
  SkillPreferences,
} from '../src/shared/skills';

const SKILLS: readonly SkillEntry[] = [
  {
    name: 'grilling',
    description: 'Grill the user relentlessly about a plan.',
    filePath: '/home/user/.agents/skills/grilling/SKILL.md',
    baseDir: '/home/user/.agents/skills/grilling',
    sourceKind: 'user',
  },
  {
    name: 'workspace-repo-status',
    description: 'List open issues and pull requests across repos.',
    filePath: '/work/.pi/skills/workspace-repo-status/SKILL.md',
    baseDir: '/work/.pi/skills/workspace-repo-status',
    sourceKind: 'project',
    projectName: 'workspace',
    projectDirectory: '/work',
  },
];

const COMMANDS: readonly CommandEntry[] = [
  { name: 'settings', description: 'Open settings menu', commandType: 'builtin' },
  {
    name: 'model',
    description: 'Select model (opens selector UI)',
    argumentHint: '<provider/model>',
    commandType: 'builtin',
  },
  { name: 'subagents', description: 'Open the subagents fleet', commandType: 'extension' },
  { name: 'review', description: 'Review the current diff for issues', commandType: 'prompt' },
];

const COUNTS: Readonly<Record<string, SkillInvocationCounts>> = {
  grilling: {
    last30: { explicit: 2, agentLoaded: 3 },
    allTime: { explicit: 4, agentLoaded: 6 },
  },
};

function preferences(overrides: Partial<SkillPreferences> = {}): SkillPreferences {
  return { order: 'skills', window: '30d', disabledSkills: [], ...overrides };
}

function view(
  overrides: {
    filter?: string;
    preferences?: Partial<SkillPreferences>;
    skills?: readonly SkillEntry[];
    commands?: readonly CommandEntry[];
    counts?: Readonly<Record<string, SkillInvocationCounts>>;
  } = {},
) {
  return buildSkillsView({
    skills: overrides.skills ?? SKILLS,
    commands: overrides.commands ?? COMMANDS,
    preferences: preferences(overrides.preferences),
    counts: overrides.counts ?? COUNTS,
    filter: overrides.filter ?? '',
  });
}

describe('Skills settings view model', () => {
  it('uses the settled copy, defaults and control labels', () => {
    const result = view();
    expect(result.intro).toBe(
      'Turning a skill off hides it globally by name from new Drafts and Sessions; already-running Sessions keep the skills they loaded.',
    );
    expect(result.filterPlaceholder).toBe('Filter skills and commands…');
    expect(result.filterLabel).toBe('Filter skills and commands');
    expect(result.readOnlyLabel).toBe('Read-only');
    expect(result.order).toBe('skills');
    expect(result.window).toBe('30d');
    expect(result.orderControl).toEqual({
      label: 'Show first',
      groupLabel: 'Order of Skills and Commands',
      options: [
        { value: 'skills', label: 'Skills', active: true },
        { value: 'commands', label: 'Commands', active: false },
      ],
    });
    expect(result.windowControl).toEqual({
      label: 'Invocations',
      groupLabel: 'Invocation time window',
      options: [
        { value: '30d', label: 'Last 30 days', active: true },
        { value: 'all', label: 'All time', active: false },
      ],
    });
    expect(result.summary).toBe('2 skills · 4 commands');
  });

  it('puts Skills first by default and flips section order immediately', () => {
    expect(view().sections.map((section) => section.id)).toEqual(['skills', 'commands']);
    const flipped = view({ preferences: { order: 'commands' } });
    expect(flipped.sections.map((section) => section.id)).toEqual(['commands', 'skills']);
    expect(flipped.orderControl.options.find((option) => option.value === 'commands')?.active).toBe(
      true,
    );
  });

  it('filters skills by name or description and commands by name, description or hint', () => {
    expect(view({ filter: 'GRILL' }).sections[0]?.skills.map((row) => row.name)).toEqual([
      'grilling',
    ]);
    expect(view({ filter: 'repo-status' }).sections[0]?.skills.map((row) => row.name)).toEqual([
      'workspace-repo-status',
    ]);
    expect(view({ filter: 'selector' }).sections[1]?.commands.map((row) => row.name)).toEqual([
      'model',
    ]);
    expect(
      view({ filter: '<provider/model>' }).sections[1]?.commands.map((row) => row.name),
    ).toEqual(['model']);
    const filtered = view({ filter: 'grill' });
    expect(filtered.summary).toBe('1 of 2 skills · 0 of 4 commands');
    expect(filtered.sections[0]?.count).toBe(1);
    expect(filtered.sections[1]?.count).toBe(0);
    expect(filtered.sections[1]?.emptyState).toBe('No matching commands');
  });

  it('shows the selected window as primary with its label and the other window muted', () => {
    const recent = view().sections[0]?.skills[0];
    expect(recent).toMatchObject({
      name: 'grilling',
      description: 'Grill the user relentlessly about a plan.',
      sourceLabel: 'User',
      off: false,
      metric: {
        count: 5,
        label: 'last 30 days',
        secondary: '10 all time',
        tooltip:
          '5 invocations in Pocockpit sessions in the last 30 days · 2 explicit · 3 agent-loaded · 10 all time (4 explicit · 6 agent-loaded)',
      },
    });

    const all = view({ preferences: { window: 'all' } }).sections[0]?.skills[0];
    expect(all?.metric).toEqual({
      count: 10,
      label: 'all time',
      secondary: '5 last 30d',
      tooltip:
        '10 invocations in Pocockpit sessions all time · 4 explicit · 6 agent-loaded · 5 last 30 days (2 explicit · 3 agent-loaded)',
    });
    expect(
      view({ preferences: { window: 'all' } }).windowControl.options.find(
        (option) => option.value === 'all',
      )?.active,
    ).toBe(true);
  });

  it('shows zero counts and sensible labels before any skill has been invoked', () => {
    const row = view({ counts: {} }).sections[0]?.skills[1];
    expect(row?.sourceLabel).toBe('Project · workspace');
    expect(row?.metric).toEqual({
      count: 0,
      label: 'last 30 days',
      secondary: '0 all time',
      tooltip:
        '0 invocations in Pocockpit sessions in the last 30 days · 0 explicit · 0 agent-loaded · 0 all time (0 explicit · 0 agent-loaded)',
    });
  });

  it('marks disabled skills off without hiding their row', () => {
    const off = view({ preferences: { disabledSkills: ['grilling'] } }).sections[0]?.skills[0];
    expect(off?.off).toBe(true);
    expect(
      view({ preferences: { disabledSkills: ['grilling'] } }).sections[0]?.skills,
    ).toHaveLength(2);
    expect(view().sections[0]?.skills[0]?.off).toBe(false);
  });

  it('builds read-only command rows with slash names, hints and type badges', () => {
    const section = view().sections[1];
    expect(section).toMatchObject({ id: 'commands', title: 'Commands', readOnly: true, count: 4 });
    expect(section?.commands).toEqual([
      {
        name: 'settings',
        slashName: '/settings',
        description: 'Open settings menu',
        argumentHint: null,
        commandType: 'builtin',
        typeBadge: 'Built-in',
        readOnly: true,
      },
      {
        name: 'model',
        slashName: '/model',
        description: 'Select model (opens selector UI)',
        argumentHint: '<provider/model>',
        commandType: 'builtin',
        typeBadge: 'Built-in',
        readOnly: true,
      },
      {
        name: 'subagents',
        slashName: '/subagents',
        description: 'Open the subagents fleet',
        argumentHint: null,
        commandType: 'extension',
        typeBadge: 'Extension',
        readOnly: true,
      },
      {
        name: 'review',
        slashName: '/review',
        description: 'Review the current diff for issues',
        argumentHint: null,
        commandType: 'prompt',
        typeBadge: 'Prompt template',
        readOnly: true,
      },
    ]);
    expect(view().sections[0]).toMatchObject({
      id: 'skills',
      title: 'Skills',
      readOnly: false,
    });
  });

  it('provides independent per-section empty states', () => {
    const noSkills = view({ skills: [] });
    expect(noSkills.sections[0]?.emptyState).toBe('No matching skills');
    expect(noSkills.sections[0]?.count).toBe(0);
    expect(noSkills.sections[1]?.emptyState).toBeNull();

    const noCommands = view({ commands: [] });
    expect(noCommands.sections[0]?.emptyState).toBeNull();
    expect(noCommands.sections[1]?.emptyState).toBe('No matching commands');

    const none = view({ skills: [], commands: [] });
    expect(none.sections.map((section) => section.emptyState)).toEqual([
      'No matching skills',
      'No matching commands',
    ]);
    expect(none.summary).toBe('0 skills · 0 commands');
  });
});
