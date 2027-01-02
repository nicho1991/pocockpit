import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  APP_STATE_FILENAME,
  CATALOG_VERSION,
  createStateStore,
  mergeAppState,
  parseAppState,
  readAppState,
  writeAppState,
} from '../src/main/app-state';
import type {
  AppState,
  CatalogState,
  RememberedSession,
  StateErrorLogger,
} from '../src/main/app-state';
import type { AttachmentsState } from '../src/shared/attachment-store';
import { CONVERSATIONS_STATE_VERSION } from '../src/shared/conversation';
import { SKILL_PREFERENCES_SECTION_VERSION } from '../src/shared/skill-preferences';
import type { SkillPreferencesState } from '../src/shared/skill-preferences';
import { SKILL_INVOCATIONS_STATE_VERSION } from '../src/shared/skill-invocations';
import type { SkillInvocationsState } from '../src/shared/skill-invocations';
import type { ConversationRecord, ConversationsState } from '../src/shared/conversation';
import { QUESTIONNAIRES_STATE_VERSION } from '../src/shared/questionnaire';
import type { QuestionnaireRecord, QuestionnairesState } from '../src/shared/questionnaire';

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

function tempDirectory(): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'pocockpit-app-state-'));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

function statePathIn(directory: string): string {
  return path.join(directory, 'userData', APP_STATE_FILENAME);
}

function collectLogs(): { messages: string[]; log: StateErrorLogger } {
  const messages: string[] = [];
  return {
    messages,
    log: (message) => {
      messages.push(message);
    },
  };
}

const rememberedSession: RememberedSession = {
  id: 'sess-1',
  path: '/home/user/.pi/agent/sessions/--work--/sess-1.jsonl',
  projectId: 'p_acme',
  archived: false,
};

const catalog: CatalogState = {
  version: CATALOG_VERSION,
  projects: [
    {
      id: 'p_acme',
      name: 'Acme',
      notes: 'Q3 release focus\n- Ship Project Notes',
      archived: false,
      directory: null,
      branch: null,
      initialRepoPaths: [],
    },
  ],
  sessions: [rememberedSession],
  selectedProjectId: 'p_acme',
  lastWorkingDirectory: '/work/acme',
  focusedSessionId: 'sess-1',
};

const attachments: AttachmentsState = {
  sessions: {
    'sess-1': {
      artifacts: [
        {
          kind: 'link',
          title: 'Checkout prototype',
          ref: 'http://localhost:5173/checkout',
        },
      ],
      sandboxName: 'work-ab12cd',
    },
  },
};

const answeredQuestionnaire: QuestionnaireRecord = {
  id: 'q-answered',
  status: 'Answered',
  context: 'Lock the schema.',
  questions: [
    { prompt: 'Which database?', recommendation: 'PostgreSQL', answer: 'PostgreSQL' },
    { prompt: 'Which deployment?', answer: '' },
  ],
  remarks: 'Ready when you are.',
  createdAt: '2026-12-30T10:00:00.000Z',
  resolvedAt: '2026-12-30T10:05:00.000Z',
};

const pendingQuestionnaire: QuestionnaireRecord = {
  id: 'q-pending',
  status: 'Pending',
  questions: [{ prompt: 'First?' }, { prompt: 'Second?', recommendation: 'Recommended' }],
  createdAt: '2026-12-30T10:10:00.000Z',
};

const questionnaires: QuestionnairesState = {
  version: QUESTIONNAIRES_STATE_VERSION,
  sessions: { 'sess-1': [answeredQuestionnaire] },
};

const humanMessage: ConversationRecord = {
  id: 'm-human',
  kind: 'humanMessage',
  text: 'Fix the sidebar counts.',
  createdAt: '2026-12-30T10:00:00.000Z',
};

const agentMessage: ConversationRecord = {
  id: 'm-agent',
  kind: 'agentMessage',
  text: 'Counts fixed.',
  createdAt: '2026-12-30T10:05:00.000Z',
};

const conversations: ConversationsState = {
  version: CONVERSATIONS_STATE_VERSION,
  sessions: { 'sess-1': [humanMessage, agentMessage] },
};

describe('parseAppState catalog v4', () => {
  it('parses a valid v4 catalog with Projects, notes, membership, selection and last Working Directory', () => {
    expect(parseAppState({ catalog })).toEqual({ catalog });
  });

  it('keeps window geometry and attachments independent', () => {
    expect(
      parseAppState({
        window: { width: 900, height: 600, x: 10, y: 20 },
        catalog,
        attachments,
      }),
    ).toEqual({
      window: { width: 900, height: 600, x: 10, y: 20 },
      catalog,
      attachments,
    });
  });

  it('distinguishes an absent selectedProjectId from an explicit null', () => {
    const withoutSelection: CatalogState = {
      version: catalog.version,
      projects: catalog.projects,
      sessions: catalog.sessions,
      ...(catalog.lastWorkingDirectory !== undefined
        ? { lastWorkingDirectory: catalog.lastWorkingDirectory }
        : {}),
      ...(catalog.focusedSessionId !== undefined
        ? { focusedSessionId: catalog.focusedSessionId }
        : {}),
    };

    expect(parseAppState({ catalog: withoutSelection })?.catalog).toEqual({
      version: 4,
      projects: catalog.projects,
      sessions: catalog.sessions,
      lastWorkingDirectory: '/work/acme',
      focusedSessionId: 'sess-1',
    });
    expect(
      'selectedProjectId' in (parseAppState({ catalog: withoutSelection })?.catalog ?? {}),
    ).toBe(false);

    const explicitUngrouped = parseAppState({
      catalog: { ...withoutSelection, selectedProjectId: null },
    });
    expect(explicitUngrouped?.catalog?.selectedProjectId).toBeNull();
    expect('selectedProjectId' in (explicitUngrouped?.catalog ?? {})).toBe(true);
  });

  it('drops malformed selectedProjectId and lastWorkingDirectory values independently', () => {
    expect(
      parseAppState({
        catalog: {
          version: 4,
          projects: [],
          sessions: [],
          selectedProjectId: 42,
          lastWorkingDirectory: '   ',
        },
      }),
    ).toEqual({ catalog: { version: 4, projects: [], sessions: [] } });

    expect(
      parseAppState({
        catalog: {
          version: 4,
          projects: [],
          sessions: [],
          selectedProjectId: '',
          lastWorkingDirectory: ' /work/acme/ ',
        },
      }),
    ).toEqual({
      catalog: { version: 4, projects: [], sessions: [], lastWorkingDirectory: '/work/acme' },
    });
  });

  it('drops malformed and duplicate-id Project records without touching valid ones', () => {
    expect(
      parseAppState({
        catalog: {
          version: 4,
          projects: [
            { id: 'p_one', name: '  Acme   Labs ', notes: 'First' },
            { id: 'p_one', name: 'Duplicate id', notes: 'Dup' },
            { id: 'p_two', name: 'Acme Labs', notes: '' },
            { id: '', name: 'Missing id', notes: '' },
            { id: 'p_bad', name: '   ', notes: '' },
            { id: 'p_long', name: 'a'.repeat(61), notes: '' },
            'not-a-project',
            null,
          ],
          sessions: [],
        },
      }),
    ).toEqual({
      catalog: {
        version: 4,
        projects: [
          {
            id: 'p_one',
            name: 'Acme Labs',
            notes: 'First',
            archived: false,
            directory: null,
            branch: null,
            initialRepoPaths: [],
          },
          {
            id: 'p_two',
            name: 'Acme Labs',
            notes: '',
            archived: false,
            directory: null,
            branch: null,
            initialRepoPaths: [],
          },
        ],
        sessions: [],
      },
    });
  });

  it('drops malformed Session records and normalizes dangling projectId to absent', () => {
    expect(
      parseAppState({
        catalog: {
          version: 4,
          projects: [{ id: 'p_acme', name: 'Acme', notes: '' }],
          sessions: [
            rememberedSession,
            { id: 'dangling', path: '/x.jsonl', archived: true, projectId: 'p_gone' },
            { id: 'ungrouped', path: '/u.jsonl', archived: false },
            { id: 'bad-project', path: '/b.jsonl', archived: false, projectId: 7 },
            { id: 'missing-path', archived: false },
            { id: '', path: '/y.jsonl', archived: false },
            { id: 'bad-flag', path: '/w.jsonl', archived: 'yes' },
            'not-an-entry',
          ],
          focusedSessionId: '',
          selectedProjectId: null,
        },
      }),
    ).toEqual({
      catalog: {
        version: 4,
        projects: [
          {
            id: 'p_acme',
            name: 'Acme',
            notes: '',
            archived: false,
            directory: null,
            branch: null,
            initialRepoPaths: [],
          },
        ],
        sessions: [
          rememberedSession,
          { id: 'dangling', path: '/x.jsonl', archived: true },
          { id: 'ungrouped', path: '/u.jsonl', archived: false },
        ],
        selectedProjectId: null,
      },
    });
  });

  it('treats explicit projectId null as absent Ungrouped and persists it omitted', () => {
    const parsed = parseAppState({
      catalog: {
        version: 4,
        projects: [{ id: 'p_acme', name: 'Acme', notes: '' }],
        sessions: [
          { id: 'explicit-null', path: '/pi/null.jsonl', archived: false, projectId: null },
        ],
      },
    });
    expect(parsed).toEqual({
      catalog: {
        version: 4,
        projects: [
          {
            id: 'p_acme',
            name: 'Acme',
            notes: '',
            archived: false,
            directory: null,
            branch: null,
            initialRepoPaths: [],
          },
        ],
        sessions: [{ id: 'explicit-null', path: '/pi/null.jsonl', archived: false }],
      },
    });

    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    expect(writeAppState(statePath, parsed ?? {})).toBe(true);
    expect(readAppState(statePath)).toEqual(parsed);
    expect(readFileSync(statePath, 'utf8')).not.toContain('projectId');
  });

  it('migrates an unversioned v1 catalog without creating Projects or keeping legacy paths', () => {
    expect(
      parseAppState({
        catalog: {
          sessions: [
            {
              id: 'sess-1',
              path: '/pi/sess-1.jsonl',
              project: '/work/legacy',
              archived: false,
            },
            { id: 'sess-2', path: '/pi/sess-2.jsonl', project: '/work/other', archived: true },
            { id: 'bad', path: '/pi/bad.jsonl', archived: false },
          ],
          focusedSessionId: 'sess-1',
          selectedProject: '/work/legacy',
        },
      }),
    ).toEqual({
      catalog: {
        version: 4,
        projects: [],
        sessions: [
          { id: 'sess-1', path: '/pi/sess-1.jsonl', archived: false },
          { id: 'sess-2', path: '/pi/sess-2.jsonl', archived: true },
        ],
        focusedSessionId: 'sess-1',
      },
    });
  });

  it('migrates a v2 catalog to v4 with active Projects and empty notes by default', () => {
    expect(
      parseAppState({
        catalog: {
          version: 2,
          projects: [{ id: 'p_one', name: 'Alpha' }],
          sessions: [{ id: 'a1', path: '/pi/a1.jsonl', archived: false, projectId: 'p_one' }],
          selectedProjectId: 'p_one',
        },
      }),
    ).toEqual({
      catalog: {
        version: 4,
        projects: [
          {
            id: 'p_one',
            name: 'Alpha',
            notes: '',
            archived: false,
            directory: null,
            branch: null,
            initialRepoPaths: [],
          },
        ],
        sessions: [{ id: 'a1', path: '/pi/a1.jsonl', archived: false, projectId: 'p_one' }],
        selectedProjectId: 'p_one',
      },
    });
  });

  it('migrates unknown notes on catalog Projects safely by dropping only that Project record', () => {
    expect(
      parseAppState({
        catalog: {
          version: 4,
          projects: [
            { id: 'p_ok', name: 'Acme', notes: '' },
            { id: 'p_missing', name: 'Missing notes' },
            { id: 'p_null', name: 'Null notes', notes: null },
            { id: 'p_number', name: 'Number notes', notes: 7 },
            { id: 'p_long', name: 'Valid', notes: 'Line one\nLine two' },
          ],
          sessions: [],
        },
      }),
    ).toEqual({
      catalog: {
        version: 4,
        projects: [
          {
            id: 'p_ok',
            name: 'Acme',
            notes: '',
            archived: false,
            directory: null,
            branch: null,
            initialRepoPaths: [],
          },
          {
            id: 'p_long',
            name: 'Valid',
            notes: 'Line one\nLine two',
            archived: false,
            directory: null,
            branch: null,
            initialRepoPaths: [],
          },
        ],
        sessions: [],
      },
    });
  });

  it('parses and preserves a Project archived flag in v4 catalogs', () => {
    const catalogWithArchived: CatalogState = {
      version: CATALOG_VERSION,
      projects: [
        {
          id: 'p_one',
          name: 'Alpha',
          notes: '',
          archived: true,
          directory: null,
          branch: null,
          initialRepoPaths: [],
        },
        {
          id: 'p_two',
          name: 'Beta',
          notes: 'Beta note',
          archived: false,
          directory: null,
          branch: null,
          initialRepoPaths: [],
        },
      ],
      sessions: [],
    };
    expect(parseAppState({ catalog: catalogWithArchived })).toEqual({
      catalog: catalogWithArchived,
    });
    expect(
      parseAppState({
        catalog: {
          version: 4,
          projects: [{ id: 'p_bad', name: 'Bad', notes: '', archived: 'yes' }],
          sessions: [],
        },
      }),
    ).toEqual({ catalog: { version: 4, projects: [], sessions: [] } });
  });

  it('migrates a v2 catalog to v4 with empty notes while preserving Projects, membership and selection', () => {
    expect(
      parseAppState({
        catalog: {
          version: 2,
          projects: [
            { id: 'p_acme', name: '  Acme   Labs ' },
            { id: 'p_empty', name: 'Empty' },
          ],
          sessions: [
            { id: 'sess-1', path: '/pi/sess-1.jsonl', archived: false, projectId: 'p_acme' },
            { id: 'sess-dangling', path: '/pi/sess-2.jsonl', archived: false, projectId: 'p_gone' },
          ],
          selectedProjectId: 'p_acme',
          lastWorkingDirectory: '/work/acme',
          focusedSessionId: 'sess-1',
        },
      }),
    ).toEqual({
      catalog: {
        version: 4,
        projects: [
          {
            id: 'p_acme',
            name: 'Acme Labs',
            notes: '',
            archived: false,
            directory: null,
            branch: null,
            initialRepoPaths: [],
          },
          {
            id: 'p_empty',
            name: 'Empty',
            notes: '',
            archived: false,
            directory: null,
            branch: null,
            initialRepoPaths: [],
          },
        ],
        sessions: [
          { id: 'sess-1', path: '/pi/sess-1.jsonl', archived: false, projectId: 'p_acme' },
          { id: 'sess-dangling', path: '/pi/sess-2.jsonl', archived: false },
        ],
        selectedProjectId: 'p_acme',
        lastWorkingDirectory: '/work/acme',
        focusedSessionId: 'sess-1',
      },
    });
  });

  it('writes v4 Projects with notes and reads them back unchanged', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    const state: AppState = { catalog };
    expect(writeAppState(statePath, state)).toBe(true);
    expect(readFileSync(statePath, 'utf8')).toContain('"notes": "Q3 release focus');
    expect(readAppState(statePath)).toEqual(state);
  });

  it('rejects unknown catalog versions and non-array sessions', () => {
    expect(parseAppState({ catalog: { version: 1, sessions: [] } })).toEqual({});
    expect(parseAppState({ catalog: { version: 99, sessions: [] } })).toEqual({});
    expect(parseAppState({ catalog: { version: 2, projects: [], sessions: 'nope' } })).toEqual({});
    expect(parseAppState({ catalog: { version: 4, projects: [], sessions: 'nope' } })).toEqual({});
  });

  it('drops invalid fields independently and rejects non-object state', () => {
    expect(parseAppState({ window: { width: -1, height: 600 }, catalog })).toEqual({ catalog });
    expect(parseAppState({ window: { width: 800, height: 600 }, catalog: 'nope' })).toEqual({
      window: { width: 800, height: 600 },
    });
    expect(parseAppState({ attachments: { sessions: { sess1: { artifacts: 'nope' } } } })).toEqual({
      attachments: { sessions: {} },
    });
    expect(parseAppState({ lastProject: '/home/user/stale' })).toEqual({});
    for (const value of [null, undefined, [], 'state', 7, true]) {
      expect(parseAppState(value)).toBeNull();
    }
  });
});

describe('parseAppState questionnaires', () => {
  it('parses versioned Questionnaires state and keeps sections independent', () => {
    expect(parseAppState({ questionnaires })).toEqual({ questionnaires });
    expect(
      parseAppState({
        window: { width: 900, height: 600 },
        catalog,
        attachments,
        questionnaires: {
          version: QUESTIONNAIRES_STATE_VERSION,
          sessions: { 'sess-1': [answeredQuestionnaire, pendingQuestionnaire] },
        },
      }),
    ).toEqual({
      window: { width: 900, height: 600 },
      catalog,
      attachments,
      questionnaires: {
        version: 1,
        sessions: {
          'sess-1': [
            answeredQuestionnaire,
            {
              ...pendingQuestionnaire,
              status: 'Stale',
              resolvedAt: pendingQuestionnaire.createdAt,
            },
          ],
        },
      },
    });
  });

  it('skips malformed Questionnaire records and Sessions', () => {
    expect(
      parseAppState({
        questionnaires: {
          version: QUESTIONNAIRES_STATE_VERSION,
          sessions: {
            s1: [
              answeredQuestionnaire,
              { id: 'broken' },
              null,
              { ...answeredQuestionnaire, id: 'bad-status', status: 'Nope' },
            ],
            s2: 'not an array',
            '': [answeredQuestionnaire],
          },
        },
      }),
    ).toEqual({
      questionnaires: { version: 1, sessions: { s1: [answeredQuestionnaire] } },
    });
  });

  it('normalizes persisted Pending records to Stale with a deterministic resolvedAt', () => {
    expect(
      parseAppState({
        questionnaires: {
          version: QUESTIONNAIRES_STATE_VERSION,
          sessions: { s1: [pendingQuestionnaire] },
        },
      }),
    ).toEqual({
      questionnaires: {
        version: 1,
        sessions: {
          s1: [
            {
              ...pendingQuestionnaire,
              status: 'Stale',
              resolvedAt: pendingQuestionnaire.createdAt,
            },
          ],
        },
      },
    });
  });

  it('drops an unknown Questionnaires version without touching other sections', () => {
    expect(
      parseAppState({
        window: { width: 900, height: 600 },
        catalog,
        attachments,
        questionnaires: { version: 2, sessions: { s1: [answeredQuestionnaire] } },
      }),
    ).toEqual({ window: { width: 900, height: 600 }, catalog, attachments });
  });
});

describe('mergeAppState', () => {
  it('merges window, catalog and attachments independently', () => {
    const current: AppState = {
      window: { width: 800, height: 600 },
      catalog,
      attachments,
    };

    expect(mergeAppState(current, { window: { width: 1000, height: 700, x: 1, y: 2 } })).toEqual({
      window: { width: 1000, height: 700, x: 1, y: 2 },
      catalog,
      attachments,
    });
    const nextCatalog: CatalogState = { version: 4, projects: [], sessions: [] };
    expect(mergeAppState(current, { catalog: nextCatalog })).toEqual({
      window: { width: 800, height: 600 },
      catalog: nextCatalog,
      attachments,
    });
    expect(mergeAppState(current, { attachments: { sessions: {} } })).toEqual({
      window: { width: 800, height: 600 },
      catalog,
      attachments: { sessions: {} },
    });
    expect(mergeAppState(current, {})).toEqual(current);
    expect(mergeAppState(null, { catalog })).toEqual({ catalog });
    expect(mergeAppState(null, {})).toEqual({});
  });

  it('merges Questionnaires shallowly and preserves them when other sections change', () => {
    const current: AppState = {
      window: { width: 800, height: 600 },
      catalog,
      attachments,
      questionnaires,
    };

    expect(mergeAppState(current, { catalog: { version: 4, projects: [], sessions: [] } })).toEqual(
      {
        window: { width: 800, height: 600 },
        catalog: { version: 4, projects: [], sessions: [] },
        attachments,
        questionnaires,
      },
    );
    const nextQuestionnaires: QuestionnairesState = { version: 1, sessions: {} };
    expect(mergeAppState(current, { questionnaires: nextQuestionnaires })).toEqual({
      window: { width: 800, height: 600 },
      catalog,
      attachments,
      questionnaires: nextQuestionnaires,
    });
    expect(mergeAppState(null, { questionnaires })).toEqual({ questionnaires });
  });
});

describe('readAppState and writeAppState', () => {
  it('writes pretty JSON with a trailing newline and reads it back', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    const state: AppState = { window: { width: 1024, height: 768 }, catalog };

    expect(writeAppState(statePath, state)).toBe(true);
    expect(readFileSync(statePath, 'utf8')).toBe(`${JSON.stringify(state, null, 2)}\n`);
    expect(readAppState(statePath)).toEqual(state);
  });

  it('creates missing parent directories', () => {
    const directory = tempDirectory();
    const statePath = path.join(directory, 'nested', 'deeper', APP_STATE_FILENAME);

    expect(writeAppState(statePath, { catalog })).toBe(true);
    expect(existsSync(statePath)).toBe(true);
  });

  it('returns null without logging when the state file does not exist', () => {
    const directory = tempDirectory();
    const { messages, log } = collectLogs();

    expect(readAppState(path.join(directory, 'missing.json'), log)).toBeNull();
    expect(messages).toEqual([]);
  });

  it('logs and returns null for unparseable JSON or an unexpected shape', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    mkdirSync(path.dirname(statePath), { recursive: true });
    writeFileSync(statePath, '{not json', 'utf8');
    const { messages, log } = collectLogs();

    expect(readAppState(statePath, log)).toBeNull();
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('failed to parse');

    writeFileSync(statePath, '["not", "an", "object"]', 'utf8');
    const unexpected = collectLogs();
    expect(readAppState(statePath, unexpected.log)).toBeNull();
    expect(unexpected.messages[0]).toContain('unexpected state shape');
  });

  it('logs and returns false when the state path cannot be written', () => {
    const directory = tempDirectory();
    const blocker = path.join(directory, 'blocker');
    writeFileSync(blocker, 'not a directory', 'utf8');
    const { messages, log } = collectLogs();

    expect(writeAppState(path.join(blocker, APP_STATE_FILENAME), { catalog }, log)).toBe(false);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('failed to write');
  });
});

describe('createStateStore', () => {
  it('persists the window geometry and v4 catalog together', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    const store = createStateStore(statePath);

    expect(store.getWindowGeometry()).toBeNull();
    expect(store.getCatalog()).toBeNull();

    expect(store.saveWindowGeometry({ width: 1200, height: 800, x: 5, y: 6 })).toBe(true);
    expect(store.saveCatalog(catalog)).toBe(true);

    expect(store.getWindowGeometry()).toEqual({ width: 1200, height: 800, x: 5, y: 6 });
    expect(store.getCatalog()).toEqual(catalog);
    expect(readAppState(statePath)).toEqual({
      window: { width: 1200, height: 800, x: 5, y: 6 },
      catalog,
    });
  });

  it('keeps the catalog when the window geometry changes and vice versa', () => {
    const directory = tempDirectory();
    const store = createStateStore(statePathIn(directory));

    expect(store.saveCatalog(catalog)).toBe(true);
    expect(store.saveWindowGeometry({ width: 800, height: 600 })).toBe(true);
    expect(store.getCatalog()).toEqual(catalog);
    expect(store.getWindowGeometry()).toEqual({ width: 800, height: 600 });

    expect(store.saveCatalog({ version: 4, projects: [], sessions: [] })).toBe(true);
    expect(store.readState()).toEqual({
      window: { width: 800, height: 600 },
      catalog: { version: 4, projects: [], sessions: [] },
    });
  });

  it('migrates a v1 state file on read and persists the v3 shape on the next save', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    mkdirSync(path.dirname(statePath), { recursive: true });
    writeFileSync(
      statePath,
      JSON.stringify({
        window: { width: 900, height: 600, x: 40, y: 50 },
        catalog: {
          sessions: [{ id: 'a1', path: '/pi/a1.jsonl', project: '/work/legacy', archived: true }],
          selectedProject: '/work/legacy',
          focusedSessionId: 'a1',
        },
        lastProject: '/home/user/stale-project',
      }),
      'utf8',
    );
    const store = createStateStore(statePath);

    expect(store.getWindowGeometry()).toEqual({ width: 900, height: 600, x: 40, y: 50 });
    expect(store.getCatalog()).toEqual({
      version: 4,
      projects: [],
      sessions: [{ id: 'a1', path: '/pi/a1.jsonl', archived: true }],
      focusedSessionId: 'a1',
    });

    expect(store.saveCatalog(store.getCatalog() ?? catalog)).toBe(true);
    const saved = JSON.parse(readFileSync(statePath, 'utf8')) as Record<string, unknown>;
    expect(saved).toEqual({
      window: { width: 900, height: 600, x: 40, y: 50 },
      catalog: {
        version: 4,
        projects: [],
        sessions: [{ id: 'a1', path: '/pi/a1.jsonl', archived: true }],
        focusedSessionId: 'a1',
      },
    });
    expect(saved).not.toHaveProperty('lastProject');
  });

  it('normalizes a dangling remembered projectId away when the catalog is read', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    mkdirSync(path.dirname(statePath), { recursive: true });
    writeFileSync(
      statePath,
      JSON.stringify({
        catalog: {
          version: 4,
          projects: [],
          sessions: [{ id: 'a1', path: '/pi/a1.jsonl', archived: false, projectId: 'p_gone' }],
        },
      }),
      'utf8',
    );
    const store = createStateStore(statePath);
    const loaded = store.getCatalog();
    expect(loaded?.sessions).toEqual([{ id: 'a1', path: '/pi/a1.jsonl', archived: false }]);

    expect(store.saveCatalog(loaded ?? catalog)).toBe(true);
    expect(readAppState(statePath)?.catalog).toEqual({
      version: 4,
      projects: [],
      sessions: [{ id: 'a1', path: '/pi/a1.jsonl', archived: false }],
    });
  });

  it('replaces an unreadable state file with a valid one on the next save', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    mkdirSync(path.dirname(statePath), { recursive: true });
    writeFileSync(statePath, 'not json', 'utf8');
    const { messages, log } = collectLogs();
    const store = createStateStore(statePath, log);

    expect(store.getCatalog()).toBeNull();
    expect(store.saveCatalog(catalog)).toBe(true);
    expect(readFileSync(statePath, 'utf8')).toBe(`${JSON.stringify({ catalog }, null, 2)}\n`);
    expect(messages.some((message) => message.includes('failed to parse'))).toBe(true);
  });

  it('persists attachments without dropping window geometry or catalog', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    const store = createStateStore(statePath);

    expect(store.saveAttachments(attachments)).toBe(true);
    expect(store.saveWindowGeometry({ width: 640, height: 480 })).toBe(true);
    const minimal: CatalogState = { version: 4, projects: [], sessions: [] };
    expect(store.saveCatalog(minimal)).toBe(true);

    expect(store.getAttachments()).toEqual(attachments);
    expect(store.getCatalog()).toEqual(minimal);
    expect(readAppState(statePath)).toEqual({
      window: { width: 640, height: 480 },
      catalog: minimal,
      attachments,
    });
  });

  it('keeps the previous state intact when an atomic write fails', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    const { messages, log } = collectLogs();
    expect(writeAppState(statePath, { catalog })).toBe(true);

    const stateDirectory = path.dirname(statePath);
    chmodSync(stateDirectory, 0o500);
    try {
      expect(
        writeAppState(statePath, { catalog: { version: 4, projects: [], sessions: [] } }, log),
      ).toBe(false);
    } finally {
      chmodSync(stateDirectory, 0o700);
    }

    expect(readAppState(statePath)).toEqual({ catalog });
    expect(readdirSync(stateDirectory)).toEqual([APP_STATE_FILENAME]);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('failed to write');
  });

  it('returns false and logs when saving fails', () => {
    const directory = tempDirectory();
    const blocker = path.join(directory, 'blocker');
    writeFileSync(blocker, 'not a directory', 'utf8');
    const { messages, log } = collectLogs();
    const store = createStateStore(path.join(blocker, APP_STATE_FILENAME), log);

    expect(store.saveCatalog(catalog)).toBe(false);
    expect(store.saveWindowGeometry({ width: 800, height: 600 })).toBe(false);
    expect(messages.filter((message) => message.includes('failed to read'))).toHaveLength(2);
    expect(messages.filter((message) => message.includes('failed to write'))).toHaveLength(2);
  });

  it('persists Questionnaires without clobbering window, catalog or attachments', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    const store = createStateStore(statePath);

    expect(store.getQuestionnaires()).toBeNull();
    expect(store.saveWindowGeometry({ width: 800, height: 600 })).toBe(true);
    expect(store.saveCatalog(catalog)).toBe(true);
    expect(store.saveAttachments(attachments)).toBe(true);
    expect(store.saveQuestionnaires(questionnaires)).toBe(true);

    expect(store.getQuestionnaires()).toEqual(questionnaires);
    expect(readAppState(statePath)).toEqual({
      window: { width: 800, height: 600 },
      catalog,
      attachments,
      questionnaires,
    });
  });

  it('keeps Questionnaires when catalog, window geometry or attachments change', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    const store = createStateStore(statePath);

    expect(store.saveQuestionnaires(questionnaires)).toBe(true);
    expect(store.saveCatalog(catalog)).toBe(true);
    expect(store.saveWindowGeometry({ width: 1024, height: 768 })).toBe(true);
    expect(store.saveAttachments(attachments)).toBe(true);

    expect(store.getQuestionnaires()).toEqual(questionnaires);
    expect(readAppState(statePath)?.questionnaires).toEqual(questionnaires);
  });
});

describe('app state conversations section', () => {
  it('parses Conversations independently and drops a malformed section without losing others', () => {
    expect(parseAppState({ catalog, questionnaires, conversations })).toEqual({
      catalog,
      questionnaires,
      conversations,
    });
    expect(parseAppState({ catalog, conversations: { version: 99, sessions: {} } })).toEqual({
      catalog,
    });
    expect(parseAppState({ conversations: 'nope' })).toEqual({});
  });

  it('merges Conversations with the other sections in both directions', () => {
    expect(mergeAppState({ conversations }, { catalog })).toEqual({ conversations, catalog });
    expect(mergeAppState({ catalog }, { conversations })).toEqual({ catalog, conversations });
    expect(mergeAppState({ conversations }, {})).toEqual({ conversations });
  });

  it('persists Conversations without clobbering window, catalog, attachments or Questionnaires', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    const store = createStateStore(statePath);

    expect(store.getConversations()).toBeNull();
    expect(store.saveWindowGeometry({ width: 800, height: 600 })).toBe(true);
    expect(store.saveCatalog(catalog)).toBe(true);
    expect(store.saveAttachments(attachments)).toBe(true);
    expect(store.saveQuestionnaires(questionnaires)).toBe(true);
    expect(store.saveConversations(conversations)).toBe(true);

    expect(store.getConversations()).toEqual(conversations);
    expect(readAppState(statePath)).toEqual({
      window: { width: 800, height: 600 },
      catalog,
      attachments,
      questionnaires,
      conversations,
    });
  });

  it('keeps Conversations when other sections are saved afterwards', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    const store = createStateStore(statePath);

    expect(store.saveConversations(conversations)).toBe(true);
    expect(store.saveQuestionnaires(questionnaires)).toBe(true);
    expect(store.saveCatalog(catalog)).toBe(true);
    expect(store.saveWindowGeometry({ width: 1024, height: 768 })).toBe(true);
    expect(store.saveAttachments(attachments)).toBe(true);

    expect(store.getConversations()).toEqual(conversations);
    expect(readAppState(statePath)?.conversations).toEqual(conversations);
  });
});

describe('app state skills and skill invocation sections', () => {
  const skillPreferences: SkillPreferencesState = {
    version: SKILL_PREFERENCES_SECTION_VERSION,
    order: 'commands',
    window: 'all',
    disabledSkills: ['deploy', 'grill-me'],
  };

  const skillInvocations: SkillInvocationsState = {
    version: SKILL_INVOCATIONS_STATE_VERSION,
    sessions: {
      'sess-1': {
        path: '/home/user/.pi/agent/sessions/--work--/sess-1.jsonl',
        processedBytes: 2048,
        nextTurn: 3,
        events: [
          { skill: 'grill-me', kind: 'explicit', timestampMs: 1_800_000_000_000, turn: 1 },
          { skill: 'grilling', kind: 'agentLoaded', timestampMs: 1_800_000_100_000, turn: 2 },
        ],
      },
    },
  };

  it('parses skill preferences and invocation cache sections independently', () => {
    expect(parseAppState({ skills: skillPreferences, skillInvocations })).toEqual({
      skills: skillPreferences,
      skillInvocations,
    });
    expect(parseAppState({ catalog, skills: skillPreferences, skillInvocations })).toEqual({
      catalog,
      skills: skillPreferences,
      skillInvocations,
    });
  });

  it('drops malformed skill sections without losing other sections', () => {
    expect(parseAppState({ catalog, skills: { version: 99, order: 'skills' } })).toEqual({
      catalog,
    });
    expect(parseAppState({ catalog, skills: 'nope' })).toEqual({ catalog });
    expect(parseAppState({ catalog, skillInvocations: { version: 2, sessions: {} } })).toEqual({
      catalog,
    });
    expect(parseAppState({ catalog, skillInvocations: { version: 1, sessions: 'nope' } })).toEqual({
      catalog,
    });
    expect(parseAppState({ skills: 'nope', skillInvocations: [] })).toEqual({});
  });

  it('falls back per field for malformed skill preference values', () => {
    expect(
      parseAppState({
        skills: {
          version: SKILL_PREFERENCES_SECTION_VERSION,
          order: 'sideways',
          window: 'all',
          disabledSkills: [' deploy ', 'deploy', '', 5, 'grill-me'],
        },
      }),
    ).toEqual({
      skills: {
        version: SKILL_PREFERENCES_SECTION_VERSION,
        order: 'skills',
        window: 'all',
        disabledSkills: ['deploy', 'grill-me'],
      },
    });
  });

  it('merges both skill sections with the existing sections in both directions', () => {
    expect(
      mergeAppState(
        { window: { width: 800, height: 600 }, catalog },
        { skills: skillPreferences, skillInvocations },
      ),
    ).toEqual({
      window: { width: 800, height: 600 },
      catalog,
      skills: skillPreferences,
      skillInvocations,
    });
    expect(mergeAppState({ skills: skillPreferences }, { catalog })).toEqual({
      skills: skillPreferences,
      catalog,
    });
    expect(mergeAppState({ skillInvocations }, {})).toEqual({ skillInvocations });
    expect(mergeAppState(null, { skills: skillPreferences })).toEqual({ skills: skillPreferences });
    const nextPreferences: SkillPreferencesState = {
      version: SKILL_PREFERENCES_SECTION_VERSION,
      order: 'skills',
      window: '30d',
      disabledSkills: [],
    };
    expect(mergeAppState({ skills: skillPreferences }, { skills: nextPreferences })).toEqual({
      skills: nextPreferences,
    });
  });

  it('persists skill preferences and invocation cache without clobbering other sections', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    const store = createStateStore(statePath);

    expect(store.getSkillPreferences()).toBeNull();
    expect(store.getSkillInvocations()).toBeNull();
    expect(store.saveWindowGeometry({ width: 800, height: 600 })).toBe(true);
    expect(store.saveCatalog(catalog)).toBe(true);
    expect(store.saveSkillPreferences(skillPreferences)).toBe(true);
    expect(store.saveSkillInvocations(skillInvocations)).toBe(true);

    expect(store.getSkillPreferences()).toEqual(skillPreferences);
    expect(store.getSkillInvocations()).toEqual(skillInvocations);
    expect(readAppState(statePath)).toEqual({
      window: { width: 800, height: 600 },
      catalog,
      skills: skillPreferences,
      skillInvocations,
    });
  });

  it('keeps skill sections when other sections are saved afterwards', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    const store = createStateStore(statePath);

    expect(store.saveSkillPreferences(skillPreferences)).toBe(true);
    expect(store.saveSkillInvocations(skillInvocations)).toBe(true);
    expect(store.saveCatalog(catalog)).toBe(true);
    expect(store.saveWindowGeometry({ width: 1024, height: 768 })).toBe(true);

    expect(store.getSkillPreferences()).toEqual(skillPreferences);
    expect(store.getSkillInvocations()).toEqual(skillInvocations);
    expect(readAppState(statePath)?.skills).toEqual(skillPreferences);
    expect(readAppState(statePath)?.skillInvocations).toEqual(skillInvocations);
  });

  it('applies defaults to an older state file without skill sections and preserves them on save', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    mkdirSync(path.dirname(statePath), { recursive: true });
    writeFileSync(statePath, JSON.stringify({ window: { width: 900, height: 600 } }), 'utf8');
    const store = createStateStore(statePath);

    expect(store.getSkillPreferences()).toBeNull();
    expect(store.getSkillInvocations()).toBeNull();

    const defaults: SkillPreferencesState = {
      version: SKILL_PREFERENCES_SECTION_VERSION,
      order: 'skills',
      window: '30d',
      disabledSkills: [],
    };
    expect(store.saveSkillPreferences(defaults)).toBe(true);
    expect(store.getWindowGeometry()).toEqual({ width: 900, height: 600 });
    expect(readAppState(statePath)).toEqual({
      window: { width: 900, height: 600 },
      skills: defaults,
    });
  });

  it('drops a corrupt stored invocation cache at read time without losing preferences', () => {
    const directory = tempDirectory();
    const statePath = statePathIn(directory);
    mkdirSync(path.dirname(statePath), { recursive: true });
    writeFileSync(
      statePath,
      JSON.stringify({
        skills: skillPreferences,
        skillInvocations: { version: 1, sessions: { 'sess-1': { path: '', processedBytes: -1 } } },
      }),
      'utf8',
    );
    const store = createStateStore(statePath);

    expect(store.getSkillPreferences()).toEqual(skillPreferences);
    expect(store.getSkillInvocations()).toEqual({ version: 1, sessions: {} });
  });
});
