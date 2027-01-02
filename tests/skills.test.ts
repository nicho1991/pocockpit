import { describe, expect, it } from 'vitest';

import {
  SKILLS_SETTINGS_COPY,
  buildInvocationTooltip,
  commandMatchesQuery,
  commandTypeLabel,
  defaultSkillPreferences,
  defaultSkillPresentation,
  filterVisibleSkills,
  formatCompositionLabel,
  mergeDiscoveredSkills,
  normalizeSkillPreferences,
  normalizeSkillPresentation,
  orderSections,
  skillMatchesQuery,
  skillSourceLabel,
  slashEmptyStateLabel,
  slashItemTag,
  windowPrimaryLabel,
  windowSecondaryLabel,
} from '../src/shared/skills';
import type {
  CommandEntry,
  SkillDiscoveryRoot,
  SkillEntry,
  SkillInvocationCounts,
} from '../src/shared/skills';

function userSkill(name: string, description = `${name} skill`): SkillEntry {
  return {
    name,
    description,
    filePath: `/home/user/.agents/skills/${name}/SKILL.md`,
    baseDir: `/home/user/.agents/skills/${name}`,
    sourceKind: 'user',
  };
}

function projectSkill(name: string, projectName: string, directory: string): SkillEntry {
  return {
    name,
    description: `${name} from ${projectName}`,
    filePath: `${directory}/.pi/skills/${name}/SKILL.md`,
    baseDir: `${directory}/.pi/skills/${name}`,
    sourceKind: 'project',
    projectName,
    projectDirectory: directory,
  };
}

function root(
  sourceKind: 'user' | 'project',
  skills: readonly SkillEntry[],
  projectName?: string,
  projectDirectory?: string,
): SkillDiscoveryRoot {
  return {
    sourceKind,
    skills,
    ...(projectName !== undefined ? { projectName } : {}),
    ...(projectDirectory !== undefined ? { projectDirectory } : {}),
  };
}

const counts = (
  last30Explicit: number,
  last30AgentLoaded: number,
  allTimeExplicit: number,
  allTimeAgentLoaded: number,
): SkillInvocationCounts => ({
  last30: { explicit: last30Explicit, agentLoaded: last30AgentLoaded },
  allTime: { explicit: allTimeExplicit, agentLoaded: allTimeAgentLoaded },
});

describe('skillSourceLabel', () => {
  it('labels user-level skills as User and project skills with their project name', () => {
    expect(skillSourceLabel(userSkill('grill-me'))).toBe('User');
    expect(skillSourceLabel(projectSkill('deploy', 'Acme', '/work/acme'))).toBe('Project · Acme');
  });

  it('falls back to the project directory basename or Project', () => {
    expect(
      skillSourceLabel({
        sourceKind: 'project',
        projectDirectory: '/work/acme/',
      }),
    ).toBe('Project · acme');
    expect(skillSourceLabel({ sourceKind: 'project', projectName: '  ' })).toBe('Project');
  });
});

describe('mergeDiscoveredSkills', () => {
  it('merges user roots first and project roots in deterministic directory order', () => {
    const merged = mergeDiscoveredSkills([
      root('project', [projectSkill('zeta-only', 'Zeta', '/work/zeta')], 'Zeta', '/work/zeta'),
      root('user', [userSkill('grill-me'), userSkill('handoff')]),
      root('project', [projectSkill('acme-only', 'Acme', '/work/acme')], 'Acme', '/work/acme'),
    ]);

    expect(merged.map((skill) => skill.name)).toEqual([
      'grill-me',
      'handoff',
      'acme-only',
      'zeta-only',
    ]);
    expect(merged.map(skillSourceLabel)).toEqual([
      'User',
      'User',
      'Project · Acme',
      'Project · Zeta',
    ]);
  });

  it('collapses duplicate names to the first discovered entry', () => {
    const user = userSkill('shared', 'user copy');
    const acme = projectSkill('shared', 'Acme', '/work/acme');
    const zeta = projectSkill('shared', 'Zeta', '/work/zeta');
    const acmeDuplicate = projectSkill('shared', 'Acme second', '/work/acme');

    const merged = mergeDiscoveredSkills([
      root('project', [zeta], 'Zeta', '/work/zeta'),
      root('project', [acmeDuplicate, acme], 'Acme', '/work/acme'),
      root('user', [user]),
    ]);

    expect(merged).toEqual([user]);
    expect(merged.map(skillSourceLabel)).toEqual(['User']);
  });

  it('keeps project-root order stable after normalizing trailing separators', () => {
    const merged = mergeDiscoveredSkills([
      root('project', [projectSkill('b', 'Bravo', '/work/bravo')], 'Bravo', '/work/bravo/'),
      root('project', [projectSkill('a', 'Alpha', '/work/alpha')], 'Alpha', '/work/alpha'),
    ]);
    expect(merged.map((skill) => skill.name)).toEqual(['a', 'b']);
  });

  it('ignores skills with blank names', () => {
    const merged = mergeDiscoveredSkills([
      root('user', [{ ...userSkill('ok'), name: '  ' }, userSkill('ok')]),
    ]);
    expect(merged.map((skill) => skill.name)).toEqual(['ok']);
  });
});

describe('filterVisibleSkills', () => {
  it('removes disabled skills by name and keeps catalog order', () => {
    const skills = [userSkill('a'), userSkill('b'), userSkill('c')];
    expect(filterVisibleSkills(skills, new Set(['b'])).map((skill) => skill.name)).toEqual([
      'a',
      'c',
    ]);
    expect(filterVisibleSkills(skills, new Set())).toEqual(skills);
  });
});

describe('skillMatchesQuery and commandMatchesQuery', () => {
  it('matches case-insensitively on name or description and keeps all on blank queries', () => {
    const skill = userSkill('Grill-Me', 'Interrogate design plans');
    expect(skillMatchesQuery(skill, '')).toBe(true);
    expect(skillMatchesQuery(skill, '   ')).toBe(true);
    expect(skillMatchesQuery(skill, 'interrogate')).toBe(true);
    expect(skillMatchesQuery(skill, 'GRILL')).toBe(true);
    expect(skillMatchesQuery(skill, 'deploy')).toBe(false);
  });

  it('matches commands on name, description or argument hint', () => {
    const command: CommandEntry = {
      name: 'model',
      description: 'Select the model',
      argumentHint: '<provider/model>',
      commandType: 'builtin',
    };
    expect(commandMatchesQuery(command, '')).toBe(true);
    expect(commandMatchesQuery(command, 'MODEL')).toBe(true);
    expect(commandMatchesQuery(command, 'select')).toBe(true);
    expect(commandMatchesQuery(command, 'provider/')).toBe(true);
    expect(commandMatchesQuery(command, 'missing')).toBe(false);
  });
});

describe('orderSections', () => {
  const items = [
    { id: 'c1', section: 'commands' },
    { id: 's1', section: 'skills' },
    { id: 'c2', section: 'commands' },
    { id: 's2', section: 'skills' },
  ] as const;

  it('orders skills first by default and commands first when selected', () => {
    expect(orderSections(items, 'skills').map((item) => item.id)).toEqual(['s1', 's2', 'c1', 'c2']);
    expect(orderSections(items, 'commands').map((item) => item.id)).toEqual([
      'c1',
      'c2',
      's1',
      's2',
    ]);
  });
});

describe('exact copy and labels', () => {
  it('pins the settled settings copy', () => {
    expect(SKILLS_SETTINGS_COPY.intro).toBe(
      'Turning a skill off hides it globally by name from new Drafts and Sessions; already-running Sessions keep the skills they loaded.',
    );
    expect(SKILLS_SETTINGS_COPY.filterPlaceholder).toBe('Filter skills and commands…');
    expect(SKILLS_SETTINGS_COPY.orderLabel).toBe('Show first');
    expect(SKILLS_SETTINGS_COPY.skillsLabel).toBe('Skills');
    expect(SKILLS_SETTINGS_COPY.commandsLabel).toBe('Commands');
    expect(SKILLS_SETTINGS_COPY.windowLabel).toBe('Invocations');
    expect(SKILLS_SETTINGS_COPY.last30).toBe('Last 30 days');
    expect(SKILLS_SETTINGS_COPY.allTime).toBe('All time');
    expect(SKILLS_SETTINGS_COPY.readOnly).toBe('Read-only');
    expect(SKILLS_SETTINGS_COPY.emptySkills).toBe('No matching skills');
    expect(SKILLS_SETTINGS_COPY.emptyCommands).toBe('No matching commands');
    expect(SKILLS_SETTINGS_COPY.emptyBoth).toBe('No matching commands or skills');
    expect(SKILLS_SETTINGS_COPY.terminalCommandTag).toBe('Command — ');
    expect(SKILLS_SETTINGS_COPY.terminalSkillTag).toBe('Skill — ');
  });

  it('labels command types with the settled badges', () => {
    expect(commandTypeLabel('builtin')).toBe('Built-in');
    expect(commandTypeLabel('extension')).toBe('Extension');
    expect(commandTypeLabel('prompt')).toBe('Prompt template');
  });

  it('labels the active and secondary invocation windows', () => {
    expect(windowPrimaryLabel('30d')).toBe('last 30 days');
    expect(windowPrimaryLabel('all')).toBe('all time');
    expect(windowSecondaryLabel(335, 'all')).toBe('335 all time');
    expect(windowSecondaryLabel(210, '30d')).toBe('210 last 30d');
  });

  it('formats deduped composition labels', () => {
    expect(formatCompositionLabel({ explicit: 0, agentLoaded: 210 })).toBe(
      '0 explicit · 210 agent-loaded',
    );
    expect(formatCompositionLabel({ explicit: 3, agentLoaded: 4 })).toBe(
      '3 explicit · 4 agent-loaded',
    );
  });

  it('builds the invocation tooltip for both active windows', () => {
    const sample = counts(0, 210, 0, 335);
    expect(buildInvocationTooltip('30d', sample)).toBe(
      '210 invocations in Pocockpit sessions in the last 30 days · 0 explicit · 210 agent-loaded · 335 all time (0 explicit · 335 agent-loaded)',
    );
    expect(buildInvocationTooltip('all', sample)).toBe(
      '335 invocations in Pocockpit sessions all time · 0 explicit · 335 agent-loaded · 210 last 30 days (0 explicit · 210 agent-loaded)',
    );
  });

  it('tags terminal slash items and keeps an empty description tag clean', () => {
    expect(slashItemTag('skill', 'Grill design plans')).toBe('Skill — Grill design plans');
    expect(slashItemTag('command', 'Select the model')).toBe('Command — Select the model');
    expect(slashItemTag('skill', undefined)).toBe('Skill');
    expect(slashItemTag('command', '   ')).toBe('Command');
  });

  it('selects slash empty-state copy from the sections that exist', () => {
    expect(slashEmptyStateLabel(true, true)).toBe('No matching commands or skills');
    expect(slashEmptyStateLabel(true, false)).toBe('No matching skills');
    expect(slashEmptyStateLabel(false, true)).toBe('No matching commands');
    expect(slashEmptyStateLabel(false, false)).toBe('No matching commands or skills');
  });
});

describe('skill presentation defaults and normalization', () => {
  it('defaults to skills-first with no disabled skills and normalizes untrusted values', () => {
    expect(defaultSkillPresentation()).toEqual({ order: 'skills', disabledSkills: [] });
    expect(normalizeSkillPresentation(undefined)).toEqual({
      order: 'skills',
      disabledSkills: [],
    });
    expect(
      normalizeSkillPresentation({
        order: 'commands',
        window: 'all',
        disabledSkills: [' hidden ', 'hidden', '', 7, 'notes'],
      }),
    ).toEqual({ order: 'commands', disabledSkills: ['hidden', 'notes'] });
    expect(normalizeSkillPresentation({ order: 'sideways' })).toEqual({
      order: 'skills',
      disabledSkills: [],
    });
  });
});

describe('skill preferences defaults and normalization', () => {
  it('defaults to skills first, last 30 days and no disabled skills', () => {
    expect(defaultSkillPreferences()).toEqual({
      order: 'skills',
      window: '30d',
      disabledSkills: [],
    });
  });

  it('keeps valid values and fills invalid or missing ones from defaults', () => {
    expect(normalizeSkillPreferences(undefined)).toEqual(defaultSkillPreferences());
    expect(normalizeSkillPreferences('nope')).toEqual(defaultSkillPreferences());
    expect(normalizeSkillPreferences({ order: 'commands', window: 'all' })).toEqual({
      order: 'commands',
      window: 'all',
      disabledSkills: [],
    });
    expect(
      normalizeSkillPreferences({ order: 'sideways', window: 7, disabledSkills: 'nope' }),
    ).toEqual(defaultSkillPreferences());
  });

  it('trims, drops non-strings and blanks, and dedupes disabled skill names in order', () => {
    expect(
      normalizeSkillPreferences({
        disabledSkills: [' deploy ', 'grill-me', 'deploy', '', '   ', 7, null, 'grill-me'],
      }),
    ).toEqual({ order: 'skills', window: '30d', disabledSkills: ['deploy', 'grill-me'] });
  });
});
