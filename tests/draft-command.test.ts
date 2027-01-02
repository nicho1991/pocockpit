import { describe, expect, it } from 'vitest';

import {
  EMPTY_DRAFT_COMMANDS,
  completeDraftCommand,
  detectSlashCommandQuery,
  filterDraftCommands,
  filterDraftCommandsForMenu,
  normalizeDraftCommandAlias,
  parseDraftCommand,
  parseDraftCommands,
  resolveDraftPreparation,
  resolveDraftSendPrompt,
} from '../src/shared/draft-command';
import type { DraftCommand } from '../src/shared/draft-command';

const commands: readonly DraftCommand[] = [
  { name: 'model', description: 'Select a model', argumentHint: '<model>' },
  { name: 'settings', description: 'Open settings' },
  { name: 'review', description: 'Review code' },
  { name: 'skill:grill-with-docs', description: '[skill] Grill the docs' },
  { name: 'skill:code-review', description: '[skill] Review code' },
  { name: 'deploy', description: '[extension] Deploy' },
];

describe('DraftCommand validation', () => {
  it('parses valid commands and preserves optional fields', () => {
    expect(parseDraftCommand({ name: 'model' })).toEqual({ name: 'model' });
    expect(
      parseDraftCommand({
        name: 'skill:grill-with-docs',
        description: 'Grill the docs',
        argumentHint: '<topic>',
      }),
    ).toEqual({
      name: 'skill:grill-with-docs',
      description: 'Grill the docs',
      argumentHint: '<topic>',
    });
    expect(parseDraftCommands(EMPTY_DRAFT_COMMANDS)).toEqual([]);
    expect(parseDraftCommands([{ name: 'model' }, { name: 'settings' }])).toEqual([
      { name: 'model' },
      { name: 'settings' },
    ]);
  });

  it('preserves typed section metadata and ignores invalid metadata values', () => {
    expect(
      parseDraftCommand({
        name: 'skill:grill-with-docs',
        kind: 'skill',
      }),
    ).toEqual({ name: 'skill:grill-with-docs', kind: 'skill' });
    expect(
      parseDraftCommand({
        name: 'review',
        description: 'Review code',
        kind: 'command',
        commandType: 'prompt',
      }),
    ).toEqual({
      name: 'review',
      description: 'Review code',
      kind: 'command',
      commandType: 'prompt',
    });
    expect(parseDraftCommand({ name: 'model', kind: 'bogus', commandType: 'nope' })).toEqual({
      name: 'model',
    });
  });

  it('rejects malformed commands and lists', () => {
    for (const value of [
      null,
      undefined,
      'model',
      [],
      {},
      { name: '' },
      { name: 7 },
      { name: 'model', description: 7 },
      { name: 'model', description: null },
      { name: 'model', argumentHint: 7 },
      { name: 'model', argumentHint: false },
    ]) {
      expect(parseDraftCommand(value)).toBeNull();
    }
    expect(parseDraftCommands(null)).toBeNull();
    expect(parseDraftCommands('model')).toBeNull();
    expect(parseDraftCommands([{ name: 'model' }, { name: '' }])).toBeNull();
    expect(parseDraftCommands([{ name: 'model' }, null])).toBeNull();
  });
});

describe('slash command query detection', () => {
  it('detects a slash query at the prompt start', () => {
    expect(detectSlashCommandQuery('/')).toEqual({ query: '', start: 0, end: 1 });
    expect(detectSlashCommandQuery('/grill')).toEqual({ query: 'grill', start: 0, end: 6 });
    expect(detectSlashCommandQuery('  /grill')).toEqual({ query: 'grill', start: 2, end: 8 });
    expect(detectSlashCommandQuery('/skill:grill-with-docs')).toEqual({
      query: 'skill:grill-with-docs',
      start: 0,
      end: 22,
    });
  });

  it('ignores prompts without a leading slash or with whitespace in the query', () => {
    for (const value of [
      '',
      'grill',
      'please /grill',
      '!ls',
      '/grill with docs',
      '/model ',
      '/grill\nnext',
    ]) {
      expect(detectSlashCommandQuery(value)).toBeNull();
    }
  });
});

describe('slash command filtering and ranking', () => {
  it('returns all commands in order for an empty query', () => {
    expect(filterDraftCommands(commands, '')).toEqual(commands);
    expect(filterDraftCommands(commands, '   ')).toEqual(commands);
  });

  it('finds skills by their bare name and exact bare matches rank first', () => {
    const matches = filterDraftCommands(commands, 'grill');
    expect(matches.map((command) => command.name)).toContain('skill:grill-with-docs');
    expect(matches[0]?.name).toBe('skill:grill-with-docs');

    const exact = filterDraftCommands(commands, 'grill-with-docs');
    expect(exact[0]?.name).toBe('skill:grill-with-docs');
  });

  it('matches non-skill commands and full skill names fuzzily', () => {
    expect(filterDraftCommands(commands, 'mod').map((command) => command.name)[0]).toBe('model');
    expect(filterDraftCommands(commands, 'stg').map((command) => command.name)).toContain(
      'settings',
    );
    expect(filterDraftCommands(commands, 'skill:code').map((command) => command.name)).toEqual([
      'skill:code-review',
    ]);
    expect(filterDraftCommands(commands, 'dep').map((command) => command.name)).toContain('deploy');
  });

  it('returns no matches for unrelated queries', () => {
    expect(filterDraftCommands(commands, 'zzzzz')).toEqual([]);
  });
});

describe('slash command completion', () => {
  it('replaces the slash query with the command and a trailing space', () => {
    const skill = commands.find((command) => command.name === 'skill:grill-with-docs');
    if (skill === undefined) {
      throw new Error('missing skill fixture');
    }
    expect(completeDraftCommand('/grill', skill)).toBe('/skill:grill-with-docs ');
    expect(completeDraftCommand('  /grill', skill)).toBe('  /skill:grill-with-docs ');
    expect(completeDraftCommand('/grill-with-docs', skill)).toBe('/skill:grill-with-docs ');
  });

  it('leaves non-slash prompts unchanged', () => {
    expect(completeDraftCommand('hello', { name: 'model' })).toBe('hello');
    expect(completeDraftCommand('/grill arg', { name: 'model' })).toBe('/grill arg');
  });
});

describe('exact bare skill alias normalization', () => {
  it('rewrites a leading exact bare skill alias to its skill command', () => {
    expect(normalizeDraftCommandAlias('/grill-with-docs', commands)).toBe('/skill:grill-with-docs');
    expect(normalizeDraftCommandAlias('  /grill-with-docs\nDo it', commands)).toBe(
      '  /skill:grill-with-docs\nDo it',
    );
    expect(normalizeDraftCommandAlias('/grill-with-docs do it', commands)).toBe(
      '/skill:grill-with-docs do it',
    );
  });

  it('keeps existing commands, non-exact input and unknown tokens unchanged', () => {
    expect(normalizeDraftCommandAlias('/model gpt', commands)).toBe('/model gpt');
    expect(normalizeDraftCommandAlias('/skill:grill-with-docs', commands)).toBe(
      '/skill:grill-with-docs',
    );
    expect(normalizeDraftCommandAlias('/grill', commands)).toBe('/grill');
    expect(normalizeDraftCommandAlias('grill-with-docs', commands)).toBe('grill-with-docs');
    expect(normalizeDraftCommandAlias('/missing', commands)).toBe('/missing');
    expect(normalizeDraftCommandAlias('/grill-with-docs', [])).toBe('/grill-with-docs');
  });

  it('prefers an exact non-skill command over a skill bare alias', () => {
    expect(
      normalizeDraftCommandAlias('/grill-with-docs', [
        { name: 'grill-with-docs' },
        { name: 'skill:grill-with-docs' },
      ]),
    ).toBe('/grill-with-docs');
  });
});

describe('Draft send resolution', () => {
  it('completes the selected slash command when the menu is active', () => {
    const resolution = resolveDraftSendPrompt({
      prompt: '/grill',
      commands,
      loading: false,
      dismissed: false,
      selectedIndex: 0,
    });
    expect(resolution.prompt).toBe('/skill:grill-with-docs');
    expect(resolution.completed).toBe(true);

    const literal = resolveDraftSendPrompt({
      prompt: 'hello world',
      commands,
      loading: false,
      dismissed: false,
      selectedIndex: 0,
    });
    expect(literal).toEqual({ prompt: 'hello world', completed: false });
  });

  it('never rewrites a dismissed prompt or a prompt while commands are loading', () => {
    expect(
      resolveDraftSendPrompt({
        prompt: '/grill-with-docs',
        commands,
        loading: false,
        dismissed: true,
        selectedIndex: 0,
      }),
    ).toEqual({ prompt: '/grill-with-docs', completed: false });

    expect(
      resolveDraftSendPrompt({
        prompt: '/grill',
        commands,
        loading: true,
        dismissed: false,
        selectedIndex: 0,
      }),
    ).toEqual({ prompt: '/grill', completed: false });

    expect(
      resolveDraftSendPrompt({
        prompt: '/missing',
        commands,
        loading: false,
        dismissed: false,
        selectedIndex: 0,
      }),
    ).toEqual({ prompt: '/missing', completed: false });
  });

  it('clamps the selected index to available matches', () => {
    const resolution = resolveDraftSendPrompt({
      prompt: '/grill',
      commands,
      loading: false,
      dismissed: false,
      selectedIndex: 99,
    });
    expect(resolution.completed).toBe(true);
    expect(resolution.prompt.startsWith('/skill:')).toBe(true);
  });
});

describe('Draft grouped slash menu model', () => {
  const typedCommands: readonly DraftCommand[] = [
    {
      name: 'model',
      description: 'Select a model',
      argumentHint: '<model>',
      kind: 'command',
      commandType: 'builtin',
    },
    {
      name: 'review',
      description: 'Review code',
      kind: 'command',
      commandType: 'prompt',
    },
    {
      name: 'skill:grill-with-docs',
      description: 'Grill the docs',
      kind: 'skill',
    },
    {
      name: 'skill:code-review',
      description: 'Review code',
      kind: 'skill',
    },
  ];

  it('groups skills before commands by default and preserves within-section order', () => {
    const model = filterDraftCommandsForMenu(typedCommands, '', {
      order: 'skills',
      disabledSkills: [],
    });
    expect(model.groups.map((group) => group.label)).toEqual(['Skills', 'Commands']);
    expect(model.groups.map((group) => group.section)).toEqual(['skills', 'commands']);
    expect(model.groups[0]?.commands.map((command) => command.name)).toEqual([
      'skill:grill-with-docs',
      'skill:code-review',
    ]);
    expect(model.groups[1]?.commands.map((command) => command.name)).toEqual(['model', 'review']);
    expect(model.matches.map((command) => command.name)).toEqual([
      'skill:grill-with-docs',
      'skill:code-review',
      'model',
      'review',
    ]);
    expect(model.emptyLabel).toBeNull();
  });

  it('flips group order and flat matches when commands come first', () => {
    const model = filterDraftCommandsForMenu(typedCommands, '', {
      order: 'commands',
      disabledSkills: [],
    });
    expect(model.groups.map((group) => group.label)).toEqual(['Commands', 'Skills']);
    expect(model.matches.map((command) => command.name)).toEqual([
      'model',
      'review',
      'skill:grill-with-docs',
      'skill:code-review',
    ]);
    expect(model.matches).toEqual(model.groups.flatMap((group) => group.commands));
  });

  it('hides empty group headers for filtered queries', () => {
    const commandOnly = filterDraftCommandsForMenu(typedCommands, 'mod', {
      order: 'skills',
      disabledSkills: [],
    });
    expect(commandOnly.groups.map((group) => group.label)).toEqual(['Commands']);
    expect(commandOnly.groups[0]?.commands.map((command) => command.name)).toEqual(['model']);
    expect(commandOnly.matches.map((command) => command.name)).toEqual(['model']);

    const skillOnly = filterDraftCommandsForMenu(typedCommands, 'grill', {
      order: 'commands',
      disabledSkills: [],
    });
    expect(skillOnly.groups.map((group) => group.label)).toEqual(['Skills']);
    expect(skillOnly.groups[0]?.commands[0]?.name).toBe('skill:grill-with-docs');
  });

  it('hides disabled skills by bare name across typed and legacy entries', () => {
    const legacyCommands: readonly DraftCommand[] = [
      { name: 'skill:grill-with-docs', description: 'Grill the docs' },
      { name: 'skill:code-review', description: 'Review code' },
      { name: 'model', description: 'Select a model' },
    ];
    const model = filterDraftCommandsForMenu(legacyCommands, 'grill', {
      order: 'skills',
      disabledSkills: ['grill-with-docs'],
    });
    expect(model.matches).toEqual([]);
    expect(model.groups).toEqual([]);
    expect(model.emptyLabel).toBe('No matching commands or skills');

    const enabled = filterDraftCommandsForMenu(legacyCommands, '', {
      order: 'skills',
      disabledSkills: ['grill-with-docs'],
    });
    expect(enabled.matches.map((command) => command.name)).toEqual(['skill:code-review', 'model']);
  });

  it('falls back to the skill: prefix when section metadata is missing', () => {
    const legacyCommands: readonly DraftCommand[] = [
      { name: 'model', description: 'Select a model' },
      { name: 'skill:grill-with-docs', description: 'Grill the docs' },
    ];
    const model = filterDraftCommandsForMenu(legacyCommands, '', {
      order: 'skills',
      disabledSkills: [],
    });
    expect(model.groups.map((group) => group.label)).toEqual(['Skills', 'Commands']);
    expect(model.groups[0]?.commands.map((command) => command.name)).toEqual([
      'skill:grill-with-docs',
    ]);
    expect(model.groups[1]?.commands.map((command) => command.name)).toEqual(['model']);
  });

  it('preserves bare-skill, alias and fuzzy ranking behavior inside groups', () => {
    const model = filterDraftCommandsForMenu(typedCommands, 'review', {
      order: 'skills',
      disabledSkills: [],
    });
    expect(model.groups.map((group) => group.label)).toEqual(['Skills', 'Commands']);
    expect(model.groups[0]?.commands.map((command) => command.name)).toEqual(['skill:code-review']);
    expect(model.groups[1]?.commands.map((command) => command.name)).toEqual(['review']);

    expect(
      filterDraftCommandsForMenu(typedCommands, 'stg', {
        order: 'skills',
        disabledSkills: [],
      }).matches,
    ).toEqual([]);
    expect(
      filterDraftCommandsForMenu(commands, 'stg', {
        order: 'skills',
        disabledSkills: [],
      }).matches.map((command) => command.name),
    ).toEqual(['settings']);

    const skill = typedCommands.find((command) => command.name === 'skill:grill-with-docs');
    if (skill === undefined) {
      throw new Error('missing skill fixture');
    }
    expect(completeDraftCommand('/grill', skill)).toBe('/skill:grill-with-docs ');
    expect(normalizeDraftCommandAlias('/grill-with-docs', typedCommands)).toBe(
      '/skill:grill-with-docs',
    );
  });

  it('selects the exact empty label from the kinds visible in the catalog', () => {
    expect(
      filterDraftCommandsForMenu(typedCommands, 'zzzzz', {
        order: 'skills',
        disabledSkills: [],
      }).emptyLabel,
    ).toBe('No matching commands or skills');

    const skillsOnly: readonly DraftCommand[] = [
      { name: 'skill:grill-with-docs', description: 'Grill the docs', kind: 'skill' },
    ];
    expect(
      filterDraftCommandsForMenu(skillsOnly, 'zzzzz', {
        order: 'skills',
        disabledSkills: [],
      }).emptyLabel,
    ).toBe('No matching skills');

    const commandsOnly: readonly DraftCommand[] = [
      { name: 'model', description: 'Select a model', kind: 'command' },
    ];
    expect(
      filterDraftCommandsForMenu(commandsOnly, 'zzzzz', {
        order: 'skills',
        disabledSkills: [],
      }).emptyLabel,
    ).toBe('No matching commands');

    expect(
      filterDraftCommandsForMenu([], 'zzzzz', { order: 'skills', disabledSkills: [] }).emptyLabel,
    ).toBe('No matching commands or skills');

    expect(
      filterDraftCommandsForMenu(skillsOnly, 'zzzzz', {
        order: 'skills',
        disabledSkills: ['grill-with-docs'],
      }).emptyLabel,
    ).toBe('No matching commands or skills');
  });

  it('exposes a flat selectable row order that skips group headers', () => {
    const model = filterDraftCommandsForMenu(typedCommands, '', {
      order: 'commands',
      disabledSkills: [],
    });
    expect(model.matches).toHaveLength(4);
    expect(model.matches.every((command) => typeof command.name === 'string')).toBe(true);
    expect(model.matches[0]?.name).toBe('model');
    expect(model.matches[3]?.name).toBe('skill:code-review');
  });

  it('resolves selected matches in the grouped row order when given precomputed matches', () => {
    const menu = filterDraftCommandsForMenu(typedCommands, 're', {
      order: 'commands',
      disabledSkills: [],
    });
    expect(menu.matches.map((command) => command.name)).toEqual(['review', 'skill:code-review']);
    const resolution = resolveDraftSendPrompt({
      prompt: '/re',
      commands: typedCommands,
      loading: false,
      dismissed: false,
      selectedIndex: 1,
      matches: menu.matches,
    });
    expect(resolution).toEqual({ prompt: '/skill:code-review', completed: true });
  });
});

describe('Draft command preparation policy', () => {
  it('stays idle on normal input and prepares when a slash query starts', () => {
    expect(
      resolveDraftPreparation(
        { directory: '/work/a', prompt: 'Fix it', preparedDirectory: null, preparedStatus: 'idle' },
        'input',
      ),
    ).toBe('none');
    expect(
      resolveDraftPreparation(
        { directory: '/work/a', prompt: '/grill', preparedDirectory: null, preparedStatus: 'idle' },
        'input',
      ),
    ).toBe('prepare');
    expect(
      resolveDraftPreparation(
        {
          directory: '/work/a',
          prompt: '/grill',
          preparedDirectory: '/work/a',
          preparedStatus: 'ready',
        },
        'input',
      ),
    ).toBe('none');
    expect(
      resolveDraftPreparation(
        { directory: null, prompt: '/grill', preparedDirectory: null, preparedStatus: 'idle' },
        'input',
      ),
    ).toBe('none');
  });

  it('re-prepares on a skills change only while a slash query is active', () => {
    expect(
      resolveDraftPreparation(
        {
          directory: '/work/a',
          prompt: '/grill',
          preparedDirectory: '/work/a',
          preparedStatus: 'ready',
        },
        'skills',
      ),
    ).toBe('prepare');
    expect(
      resolveDraftPreparation(
        {
          directory: '/work/a',
          prompt: '/grill',
          preparedDirectory: null,
          preparedStatus: 'idle',
        },
        'skills',
      ),
    ).toBe('prepare');
    expect(
      resolveDraftPreparation(
        {
          directory: '/work/a',
          prompt: 'Fix it',
          preparedDirectory: '/work/a',
          preparedStatus: 'ready',
        },
        'skills',
      ),
    ).toBe('none');
    expect(
      resolveDraftPreparation(
        { directory: null, prompt: '/grill', preparedDirectory: null, preparedStatus: 'idle' },
        'skills',
      ),
    ).toBe('none');
  });

  it('cancels a prepared runtime on directory change without a slash query and prepares with one', () => {
    expect(
      resolveDraftPreparation(
        {
          directory: '/work/b',
          prompt: 'Fix it',
          preparedDirectory: '/work/a',
          preparedStatus: 'ready',
        },
        'directory',
      ),
    ).toBe('cancel');
    expect(
      resolveDraftPreparation(
        { directory: '/work/b', prompt: 'Fix it', preparedDirectory: null, preparedStatus: 'idle' },
        'directory',
      ),
    ).toBe('none');
    expect(
      resolveDraftPreparation(
        {
          directory: '/work/b',
          prompt: '/grill',
          preparedDirectory: '/work/a',
          preparedStatus: 'ready',
        },
        'directory',
      ),
    ).toBe('prepare');
    expect(
      resolveDraftPreparation(
        {
          directory: null,
          prompt: '/grill',
          preparedDirectory: '/work/a',
          preparedStatus: 'ready',
        },
        'directory',
      ),
    ).toBe('cancel');
  });
});
