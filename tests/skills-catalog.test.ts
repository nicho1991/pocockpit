import { describe, expect, it, vi } from 'vitest';

import {
  PI_1_10_BUILTIN_SLASH_COMMANDS,
  createSkillsCatalogService,
  discoverSkillsCatalog,
  resolveSkillProjectDirectories,
} from '../src/main/skill-catalog';
import type {
  CatalogLoaderCommand,
  CatalogLoaderExtension,
  CatalogLoaderPrompt,
  CatalogLoaderSkill,
  CatalogRootInput,
  CatalogResourceLoader,
  LoadCatalogRoot,
} from '../src/main/skill-catalog';
import type { SkillPreferencesState } from '../src/shared/skill-preferences';
import { SKILL_PREFERENCES_SECTION_VERSION } from '../src/shared/skill-preferences';
import { skillSourceLabel } from '../src/shared/skills';
import type { SkillInvocationCounts } from '../src/shared/skills';

interface FakeRoot {
  readonly skills?: readonly CatalogLoaderSkill[];
  readonly prompts?: readonly CatalogLoaderPrompt[];
  readonly extensions?: readonly CatalogLoaderExtension[];
  readonly fail?: boolean;
}

function loaderSkill(
  name: string,
  scope: 'user' | 'project' | 'temporary' = 'user',
  overrides: Partial<CatalogLoaderSkill> = {},
): CatalogLoaderSkill {
  return {
    name,
    description: `${name} description`,
    filePath: `/skills/${name}/SKILL.md`,
    baseDir: `/skills/${name}`,
    sourceInfo: { scope },
    ...overrides,
  };
}

function extensionWithCommands(commands: readonly CatalogLoaderCommand[]): CatalogLoaderExtension {
  const map = new Map<string, CatalogLoaderCommand>();
  for (const command of commands) {
    map.set(command.name ?? command.invocationName ?? '', command);
  }
  return { commands: map };
}

function createFakeLoadRoot(roots: Readonly<Record<string, FakeRoot>>): {
  readonly loadRoot: LoadCatalogRoot;
  readonly calls: CatalogRootInput[];
  readonly reloadCalls: string[];
} {
  const calls: CatalogRootInput[] = [];
  const reloadCalls: string[] = [];
  const loadRoot: LoadCatalogRoot = (input) => {
    calls.push(input);
    const root = roots[input.cwd];
    if (root === undefined || root.fail === true) {
      throw new Error(`failed to load ${input.cwd}`);
    }
    const loader: CatalogResourceLoader = {
      reload() {
        reloadCalls.push(input.cwd);
      },
      getSkills: () => ({ skills: root.skills ?? [] }),
      getPrompts: () => ({ prompts: root.prompts ?? [] }),
      getExtensions: () => ({ extensions: root.extensions ?? [] }),
    };
    return loader;
  };
  return { loadRoot, calls, reloadCalls };
}

describe('resolveSkillProjectDirectories', () => {
  it('drops missing directories, dedupes, keeps names, and sorts normalized paths', () => {
    expect(
      resolveSkillProjectDirectories([
        { name: 'Zeta', directory: '/work/zeta/' },
        { name: 'Missing', directory: null },
        { name: 'Blank', directory: '  ' },
        { name: 'Alpha', directory: '/work/alpha' },
        { name: 'Alpha duplicate', directory: '/work/alpha/./' },
        { name: null, directory: '/work/beta' },
      ]),
    ).toEqual([
      { directory: '/work/alpha', name: 'Alpha' },
      { directory: '/work/beta' },
      { directory: '/work/zeta', name: 'Zeta' },
    ]);
  });
});

describe('discoverSkillsCatalog', () => {
  it('maps user and project skills from pi scopes and merges them deterministically', async () => {
    const fake = createFakeLoadRoot({
      '/agent': {
        skills: [
          loaderSkill('shared', 'user', { disableModelInvocation: true }),
          loaderSkill('ignored-on-user-root', 'project'),
        ],
      },
      '/work/acme': {
        skills: [
          loaderSkill('deploy', 'project', {
            description: 'Deploy the app',
            filePath: '/work/acme/.pi/skills/deploy/SKILL.md',
            baseDir: '/work/acme/.pi/skills/deploy',
          }),
          loaderSkill('shared', 'user'),
          loaderSkill('acme-user-only', 'user'),
        ],
      },
      '/work/fallback': {
        skills: [loaderSkill('fallback-only', 'project')],
      },
      '/work/zeta': {
        skills: [loaderSkill('shared', 'project'), loaderSkill('zeta-only', 'project')],
      },
    });

    const catalog = await discoverSkillsCatalog({
      agentDir: '/agent',
      projectDirectories: [
        { name: 'Zeta', directory: '/work/zeta/' },
        { name: 'Acme', directory: '/work/acme' },
        { name: '', directory: '/work/fallback' },
        { name: 'Acme again', directory: '/work/acme/./' },
      ],
      loadRoot: fake.loadRoot,
      resolveProjectTrusted: () => true,
      builtinCommands: [{ name: 'model', description: 'Select model' }],
    });

    expect(fake.calls).toEqual([
      { cwd: '/agent', agentDir: '/agent', trusted: true },
      { cwd: '/work/acme', agentDir: '/agent', trusted: true },
      { cwd: '/work/fallback', agentDir: '/agent', trusted: true },
      { cwd: '/work/zeta', agentDir: '/agent', trusted: true },
    ]);
    expect(fake.reloadCalls).toEqual(['/agent', '/work/acme', '/work/fallback', '/work/zeta']);
    expect(catalog.skills.map((skill) => skill.name)).toEqual([
      'shared',
      'deploy',
      'fallback-only',
      'zeta-only',
    ]);
    expect(catalog.skills.map(skillSourceLabel)).toEqual([
      'User',
      'Project · Acme',
      'Project · fallback',
      'Project · Zeta',
    ]);
    expect(catalog.skills[0]).toEqual({
      name: 'shared',
      description: 'shared description',
      filePath: '/skills/shared/SKILL.md',
      baseDir: '/skills/shared',
      sourceKind: 'user',
      disableModelInvocation: true,
    });
    expect(catalog.skills[1]).toEqual({
      name: 'deploy',
      description: 'Deploy the app',
      filePath: '/work/acme/.pi/skills/deploy/SKILL.md',
      baseDir: '/work/acme/.pi/skills/deploy',
      sourceKind: 'project',
      projectName: 'Acme',
      projectDirectory: '/work/acme',
      disableModelInvocation: false,
    });
  });

  it('gates project skills and commands on pi project trust', async () => {
    const fake = createFakeLoadRoot({
      '/agent': { skills: [loaderSkill('user-skill', 'user')] },
      '/work/trusted': {
        skills: [loaderSkill('trusted-skill', 'project')],
        prompts: [{ name: 'trusted-prompt', description: 'Trusted' }],
      },
      '/work/untrusted': {
        skills: [loaderSkill('untrusted-skill', 'project')],
        prompts: [{ name: 'untrusted-prompt', description: 'Untrusted' }],
      },
    });

    const catalog = await discoverSkillsCatalog({
      agentDir: '/agent',
      projectDirectories: [
        { name: 'Trusted', directory: '/work/trusted' },
        { name: 'Untrusted', directory: '/work/untrusted' },
      ],
      loadRoot: fake.loadRoot,
      resolveProjectTrusted: (directory) => directory === '/work/trusted',
      builtinCommands: [],
    });

    expect(fake.calls).toEqual([
      { cwd: '/agent', agentDir: '/agent', trusted: true },
      { cwd: '/work/trusted', agentDir: '/agent', trusted: true },
      { cwd: '/work/untrusted', agentDir: '/agent', trusted: false },
    ]);
    expect(catalog.skills.map((skill) => skill.name)).toEqual(['user-skill', 'trusted-skill']);
    expect(catalog.commands.map((command) => command.name)).toEqual(['trusted-prompt']);
  });

  it('tolerates failing roots and keeps root outputs deterministic', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const fake = createFakeLoadRoot({
        '/agent': { skills: [loaderSkill('user-skill', 'user')] },
        '/work/broken': { fail: true },
        '/work/ok': { skills: [loaderSkill('ok-skill', 'project')] },
      });
      const catalog = await discoverSkillsCatalog({
        agentDir: '/agent',
        projectDirectories: [
          { name: 'Broken', directory: '/work/broken' },
          { name: 'Ok', directory: '/work/ok' },
        ],
        loadRoot: fake.loadRoot,
        resolveProjectTrusted: () => true,
        builtinCommands: [],
      });

      expect(catalog.skills.map((skill) => skill.name)).toEqual(['user-skill', 'ok-skill']);
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('classifies builtins, prompts, and extension commands in pi precedence order', async () => {
    const fake = createFakeLoadRoot({
      '/agent': {
        prompts: [
          { name: 'review', description: '  Raw user description  ', argumentHint: ' <target> ' },
          { name: 'model', description: 'Prompt shadowed by builtin' },
          { name: 'shared-prompt', description: 'User prompt' },
          { name: 'skill:not-a-command', description: 'Skill command' },
        ],
        extensions: [
          extensionWithCommands([
            { name: 'deploy', invocationName: 'deploy', description: '  Deploy the app  ' },
            { name: 'model', invocationName: 'model', description: 'Conflicting builtin' },
            { name: 'raw-name', invocationName: 'renamed', description: 'Renamed extension' },
            { name: 'skill:hidden', description: 'Skill extension' },
          ]),
        ],
      },
      '/work/acme': {
        prompts: [
          { name: 'shared-prompt', description: 'Project duplicate' },
          { name: 'project-prompt', description: 'Project prompt' },
        ],
        extensions: [
          extensionWithCommands([
            { name: 'review', invocationName: 'review', description: 'Duplicate prompt name' },
            { name: 'project-ext', description: 'Project extension' },
          ]),
        ],
      },
    });

    const catalog = await discoverSkillsCatalog({
      agentDir: '/agent',
      projectDirectories: [{ name: 'Acme', directory: '/work/acme' }],
      loadRoot: fake.loadRoot,
      resolveProjectTrusted: () => true,
      builtinCommands: [
        { name: 'settings', description: 'Open settings menu' },
        { name: 'model', description: 'Select model', argumentHint: '<provider/model>' },
      ],
    });

    expect(catalog.commands).toEqual([
      { name: 'settings', description: 'Open settings menu', commandType: 'builtin' },
      {
        name: 'model',
        description: 'Select model',
        argumentHint: '<provider/model>',
        commandType: 'builtin',
      },
      {
        name: 'review',
        description: 'Raw user description',
        argumentHint: '<target>',
        commandType: 'prompt',
      },
      { name: 'shared-prompt', description: 'User prompt', commandType: 'prompt' },
      { name: 'project-prompt', description: 'Project prompt', commandType: 'prompt' },
      { name: 'deploy', description: 'Deploy the app', commandType: 'extension' },
      { name: 'renamed', description: 'Renamed extension', commandType: 'extension' },
      { name: 'project-ext', description: 'Project extension', commandType: 'extension' },
    ]);
  });

  it('uses the pinned pi 1.10.0 builtin slash command metadata by default', async () => {
    expect(PI_1_10_BUILTIN_SLASH_COMMANDS).toHaveLength(24);
    expect(new Set(PI_1_10_BUILTIN_SLASH_COMMANDS.map((command) => command.name)).size).toBe(24);
    expect(
      PI_1_10_BUILTIN_SLASH_COMMANDS.filter((command) => command.argumentHint !== undefined),
    ).toEqual([
      {
        name: 'model',
        description: 'Select model (opens selector UI)',
        argumentHint: '<provider/model>',
      },
      { name: 'thinking', description: 'Set thinking level', argumentHint: '<level>' },
      {
        name: 'bug',
        description: 'Report a bug to the Pi developers',
        argumentHint: '<description>',
      },
      {
        name: 'login',
        description: 'Configure provider authentication',
        argumentHint: '<provider>',
      },
    ]);
    expect(PI_1_10_BUILTIN_SLASH_COMMANDS.at(-1)).toEqual({
      name: 'quit',
      description: 'Quit pi',
    });

    const fake = createFakeLoadRoot({ '/agent': {} });
    const catalog = await discoverSkillsCatalog({
      agentDir: '/agent',
      projectDirectories: [],
      loadRoot: fake.loadRoot,
      resolveProjectTrusted: () => true,
    });

    expect(catalog.commands).toHaveLength(24);
    expect(catalog.commands.every((command) => command.commandType === 'builtin')).toBe(true);
    expect(catalog.commands.map((command) => command.name)).toEqual(
      PI_1_10_BUILTIN_SLASH_COMMANDS.map((command) => command.name),
    );
  });
});

describe('createSkillsCatalogService', () => {
  function createFakeAppState(initial: SkillPreferencesState | null): {
    readonly state: {
      getSkillPreferences(): SkillPreferencesState | null;
      saveSkillPreferences(next: SkillPreferencesState): boolean;
    };
    readonly saves: SkillPreferencesState[];
  } {
    let stored = initial;
    const saves: SkillPreferencesState[] = [];
    return {
      saves,
      state: {
        getSkillPreferences: () => stored,
        saveSkillPreferences: (next) => {
          saves.push(next);
          stored = next;
          return true;
        },
      },
    };
  }

  it('returns default preferences, discovered catalog, and injected counts', async () => {
    const fake = createFakeLoadRoot({
      '/agent': {
        skills: [loaderSkill('grill', 'user')],
        prompts: [{ name: 'review', description: 'Review code' }],
      },
      '/work/acme': { skills: [loaderSkill('deploy', 'project')] },
    });
    const appState = createFakeAppState(null);
    const counts: Record<string, SkillInvocationCounts> = {
      grill: {
        last30: { explicit: 1, agentLoaded: 2 },
        allTime: { explicit: 3, agentLoaded: 4 },
      },
    };
    const service = createSkillsCatalogService({
      appState: appState.state,
      agentDir: '/agent',
      getProjectDirectories: () => [{ name: 'Acme', directory: '/work/acme' }],
      loadRoot: fake.loadRoot,
      resolveProjectTrusted: () => true,
      builtinCommands: [{ name: 'model', description: 'Select model' }],
      getCounts: () => counts,
    });

    const overview = await service.getOverview();
    expect(overview.preferences).toEqual({ order: 'skills', window: '30d', disabledSkills: [] });
    expect(overview.skills.map((skill) => skill.name)).toEqual(['grill', 'deploy']);
    expect(overview.commands.map((command) => command.name)).toEqual(['model', 'review']);
    expect(overview.counts).toEqual(counts);
  });

  it('persists order, window, toggle, and disabled-set updates and reuses the catalog snapshot', async () => {
    const fake = createFakeLoadRoot({
      '/agent': { skills: [loaderSkill('grill', 'user'), loaderSkill('deploy', 'user')] },
    });
    const appState = createFakeAppState({
      version: SKILL_PREFERENCES_SECTION_VERSION,
      order: 'commands',
      window: 'all',
      disabledSkills: ['old'],
    });
    const service = createSkillsCatalogService({
      appState: appState.state,
      agentDir: '/agent',
      getProjectDirectories: () => [],
      loadRoot: fake.loadRoot,
      resolveProjectTrusted: () => true,
      builtinCommands: [],
    });

    const initial = await service.getOverview();
    expect(initial.preferences).toEqual({
      order: 'commands',
      window: 'all',
      disabledSkills: ['old'],
    });
    expect(initial.counts).toEqual({});
    const callsAfterOverview = fake.calls.length;

    const toggledOff = await service.updatePreferences({
      type: 'toggle',
      name: 'deploy',
      enabled: false,
    });
    expect(toggledOff.preferences.disabledSkills).toEqual(['old', 'deploy']);
    expect(appState.saves.at(-1)).toEqual({
      version: SKILL_PREFERENCES_SECTION_VERSION,
      order: 'commands',
      window: 'all',
      disabledSkills: ['old', 'deploy'],
    });

    const toggledOn = await service.updatePreferences({
      type: 'toggle',
      name: 'old',
      enabled: true,
    });
    expect(toggledOn.preferences.disabledSkills).toEqual(['deploy']);

    const order = await service.updatePreferences({ type: 'order', order: 'skills' });
    expect(order.preferences.order).toBe('skills');

    const window = await service.updatePreferences({ type: 'window', window: '30d' });
    expect(window.preferences.window).toBe('30d');

    const disabled = await service.updatePreferences({
      type: 'disabled-skills',
      disabledSkills: [' zeta ', 'zeta', '', 'grill'],
    });
    expect(disabled.preferences.disabledSkills).toEqual(['zeta', 'grill']);
    expect(disabled.skills.map((skill) => skill.name)).toEqual(['grill', 'deploy']);
    expect(disabled.commands).toEqual([]);
    expect(fake.calls.length).toBe(callsAfterOverview);
  });

  it('discovers once lazily for preference updates before any overview read', async () => {
    const fake = createFakeLoadRoot({
      '/agent': { skills: [loaderSkill('grill', 'user')] },
    });
    const appState = createFakeAppState(null);
    const service = createSkillsCatalogService({
      appState: appState.state,
      agentDir: '/agent',
      getProjectDirectories: () => [],
      loadRoot: fake.loadRoot,
      resolveProjectTrusted: () => true,
      builtinCommands: [],
    });

    const updated = await service.updatePreferences({ type: 'order', order: 'commands' });
    expect(fake.calls).toHaveLength(1);
    expect(updated.preferences.order).toBe('commands');
    expect(updated.skills.map((skill) => skill.name)).toEqual(['grill']);
  });
});
