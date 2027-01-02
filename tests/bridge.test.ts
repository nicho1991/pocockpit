import { describe, expect, it } from 'vitest';

import {
  EMPTY_CATALOG,
  EMPTY_CONVERSATION_SNAPSHOT,
  EMPTY_QUESTIONNAIRE_SNAPSHOT,
  EMPTY_SKILLS_OVERVIEW,
  IPC_CHANNELS,
  isClipboardText,
  isPositiveInteger,
  isProjectSelection,
  isSessionIdentifier,
  isTerminalInput,
  isTerminalOutput,
  parseArchiveProjectRequest,
  parseArtifactSnapshot,
  parseCatalogSnapshot,
  parseChooseWorkingDirectoryRequest,
  parseConversationSendRequest,
  parseConversationSnapshot,
  parseConversationSnapshotRequest,
  parseCreateProjectRequest,
  parseDeleteProjectRequest,
  parseDraftCommandsResponse,
  parseDraftPrepareRequest,
  parseDraftSandboxDropRequest,
  parseDraftSandboxDropResult,
  parseDraftSandboxRetryRequest,
  parseDraftSandboxStartRequest,
  parseDraftSendRequest,
  parseDraftSendResult,
  parseMoveSessionRequest,
  parseOpenArtifactRequest,
  parseOpenArtifactResult,
  parseProjectRecord,
  parseQuestionnaireDismissRequest,
  parseQuestionnaireSnapshot,
  parseQuestionnaireSnapshotRequest,
  parseQuestionnaireSubmitRequest,
  parseRemoveQueuedMessage,
  parseRenameProjectRequest,
  parseWorkingDirectoryPick,
  parseSessionArtifact,
  parseSessionRenameRequest,
  parseSessionTerminalInput,
  parseSessionTerminalOutput,
  parseSessionTerminalSize,
  parseSandboxSnapshot,
  parseSkillsOverview,
  parseSkillsPreferencesUpdate,
  parseSandboxTerminateRequest,
  parseSandboxTerminateResult,
  parseSaveProjectNoteRequest,
  parseTerminalSize,
  parseUnarchiveProjectRequest,
  parseWindowState,
} from '../src/shared/bridge';

describe('string payload validators', () => {
  it('accepts only non-empty strings as terminal input', () => {
    expect(isTerminalInput('ls\n')).toBe(true);
    expect(isTerminalInput('')).toBe(false);
    expect(isTerminalInput(null)).toBe(false);
    expect(isTerminalInput(42)).toBe(false);
    expect(isTerminalInput({ data: 'ls' })).toBe(false);
  });

  it('accepts empty strings as terminal output', () => {
    expect(isTerminalOutput('')).toBe(true);
    expect(isTerminalOutput('prompt')).toBe(true);
    expect(isTerminalOutput(null)).toBe(false);
    expect(isTerminalOutput(['prompt'])).toBe(false);
  });

  it('accepts any string as clipboard text', () => {
    expect(isClipboardText('')).toBe(true);
    expect(isClipboardText('copied')).toBe(true);
    expect(isClipboardText(1)).toBe(false);
    expect(isClipboardText(undefined)).toBe(false);
  });
});

describe('isPositiveInteger', () => {
  it('accepts positive integers only', () => {
    expect(isPositiveInteger(1)).toBe(true);
    expect(isPositiveInteger(0)).toBe(false);
    expect(isPositiveInteger(-1)).toBe(false);
    expect(isPositiveInteger(1.5)).toBe(false);
    expect(isPositiveInteger('1')).toBe(false);
    expect(isPositiveInteger(Number.POSITIVE_INFINITY)).toBe(false);
  });
});

describe('parseTerminalSize', () => {
  it('returns a size for positive integer cols and rows', () => {
    expect(parseTerminalSize({ cols: 120, rows: 40 })).toEqual({ cols: 120, rows: 40 });
  });

  it('ignores unrelated fields', () => {
    expect(parseTerminalSize({ cols: 80, rows: 24, extra: true })).toEqual({ cols: 80, rows: 24 });
  });

  it('rejects malformed sizes', () => {
    const invalid = [
      null,
      undefined,
      'size',
      80,
      [],
      {},
      { cols: 0, rows: 24 },
      { cols: 80, rows: -1 },
      { cols: 80.5, rows: 24 },
      { cols: '80', rows: 24 },
    ];

    for (const value of invalid) {
      expect(parseTerminalSize(value)).toBeNull();
    }
  });
});

describe('parseWindowState', () => {
  it('returns the maximized and minimized booleans', () => {
    expect(parseWindowState({ maximized: true, minimized: false })).toEqual({
      maximized: true,
      minimized: false,
    });
  });

  it('rejects non-boolean or missing flags', () => {
    for (const value of [
      null,
      undefined,
      'maximized',
      {},
      { maximized: true },
      { maximized: true, minimized: 'no' },
      { maximized: 1, minimized: 0 },
    ]) {
      expect(parseWindowState(value)).toBeNull();
    }
  });
});

describe('parseCatalogSnapshot', () => {
  const session = {
    id: 'a1',
    path: '/pi/a1.jsonl',
    workingDirectory: '/work/alpha',
    projectId: 'p_alpha',
    title: 'Alpha work',
    modifiedAt: '2025-01-02T00:00:00.000Z',
    archived: false,
  };
  const projects = [
    {
      id: 'p_alpha',
      name: 'Alpha',
      notes: 'Alpha note',
      archived: false,
      directory: null,
      branch: null,
      initialRepoPaths: [],
    },
  ];

  it('accepts a valid catalog snapshot with Projects, membership, selection and last directory', () => {
    expect(
      parseCatalogSnapshot({
        projects,
        sessions: [session],
        focusedSessionId: 'a1',
        selectedProjectId: 'p_alpha',
        lastWorkingDirectory: ' /work/alpha/ ',
      }),
    ).toEqual({
      projects,
      sessions: [session],
      focusedSessionId: 'a1',
      selectedProjectId: 'p_alpha',
      lastWorkingDirectory: '/work/alpha',
    });
    expect(parseCatalogSnapshot(EMPTY_CATALOG)).toEqual(EMPTY_CATALOG);
  });

  it('accepts empty focus, explicit Ungrouped selection and no last directory', () => {
    expect(
      parseCatalogSnapshot({
        projects: [],
        sessions: [],
        focusedSessionId: null,
        selectedProjectId: null,
        lastWorkingDirectory: null,
      }),
    ).toEqual({
      projects: [],
      sessions: [],
      focusedSessionId: null,
      selectedProjectId: null,
      lastWorkingDirectory: null,
    });
  });

  it('rejects malformed snapshots, Project entries and Session entries', () => {
    for (const value of [null, undefined, [], 'catalog', { sessions: 'nope' }, {}]) {
      expect(parseCatalogSnapshot(value)).toBeNull();
    }
    const base = {
      projects,
      sessions: [session],
      focusedSessionId: null,
      selectedProjectId: null,
      lastWorkingDirectory: null,
    };
    expect(
      parseCatalogSnapshot({ ...base, projects: [{ id: '', name: 'Alpha', notes: '' }] }),
    ).toBeNull();
    expect(
      parseCatalogSnapshot({ ...base, projects: [{ id: 'p1', name: '  ', notes: '' }] }),
    ).toBeNull();
    expect(parseCatalogSnapshot({ ...base, projects: [{ id: 'p1', name: 'Alpha' }] })).toBeNull();
    expect(
      parseCatalogSnapshot({ ...base, projects: [{ id: 'p1', name: 'Alpha', notes: 7 }] }),
    ).toBeNull();
    expect(parseCatalogSnapshot({ ...base, sessions: [{ ...session, title: '' }] })).toBeNull();
    expect(
      parseCatalogSnapshot({ ...base, sessions: [{ ...session, archived: 'no' }] }),
    ).toBeNull();
    expect(
      parseCatalogSnapshot({ ...base, sessions: [{ ...session, workingDirectory: '' }] }),
    ).toBeNull();
    expect(parseCatalogSnapshot({ ...base, sessions: [{ ...session, projectId: 7 }] })).toBeNull();
    expect(parseCatalogSnapshot({ ...base, focusedSessionId: 7 })).toBeNull();
    expect(parseCatalogSnapshot({ ...base, selectedProjectId: 7 })).toBeNull();
    expect(parseCatalogSnapshot({ ...base, lastWorkingDirectory: '   ' })).toBeNull();
  });

  it('accepts a root-repo empty baseline path and rejects blank or non-string entries', () => {
    const rootProject = { ...projects[0], initialRepoPaths: [''] };
    const base = {
      projects: [rootProject],
      sessions: [],
      focusedSessionId: null,
      selectedProjectId: null,
      lastWorkingDirectory: null,
    };
    expect(parseCatalogSnapshot(base)).toEqual(base);
    for (const initialRepoPaths of [[' '], [7]]) {
      expect(
        parseCatalogSnapshot({ ...base, projects: [{ ...rootProject, initialRepoPaths }] }),
      ).toBeNull();
    }
  });

  it('validates Session identifiers and Project selections', () => {
    expect(isSessionIdentifier('a1')).toBe(true);
    expect(isSessionIdentifier('')).toBe(false);
    expect(isSessionIdentifier(7)).toBe(false);
    expect(isProjectSelection('p_alpha')).toBe(true);
    expect(isProjectSelection(null)).toBe(true);
    expect(isProjectSelection('')).toBe(false);
    expect(isProjectSelection(undefined)).toBe(false);
    expect(isProjectSelection(7)).toBe(false);
  });
});

describe('Project and Session move request validators', () => {
  it('validates and normalizes Project create requests', () => {
    expect(
      parseCreateProjectRequest({
        name: '  Acme   Labs ',
        directory: '/proj/',
        branch: 'feat/teal-kyoto-otter',
      }),
    ).toEqual({
      name: 'Acme Labs',
      directory: '/proj',
      branch: 'feat/teal-kyoto-otter',
      note: '',
    });
    expect(
      parseCreateProjectRequest({
        name: 'Ungrouped',
        directory: '/proj',
        branch: 'feat/teal-kyoto-otter',
      }),
    ).toEqual({
      name: 'Ungrouped',
      directory: '/proj',
      branch: 'feat/teal-kyoto-otter',
      note: '',
    });
    for (const value of [
      null,
      undefined,
      {},
      { name: '' },
      { name: '   ' },
      { name: 7 },
      { name: 'a'.repeat(61) },
      { name: 'Acme' },
      { name: 'Acme', directory: '/proj' },
      { name: 'Acme', branch: 'feat/teal-kyoto-otter' },
    ]) {
      expect(parseCreateProjectRequest(value)).toBeNull();
    }
  });

  it('validates Project rename and delete requests', () => {
    expect(parseRenameProjectRequest({ projectId: 'p_alpha', name: '  Beta ' })).toEqual({
      projectId: 'p_alpha',
      name: 'Beta',
    });
    for (const value of [
      null,
      {},
      { projectId: '', name: 'Beta' },
      { projectId: 'p_alpha' },
      { projectId: 'p_alpha', name: '   ' },
      { projectId: 'p_alpha', name: 'a'.repeat(61) },
      { projectId: 7, name: 'Beta' },
    ]) {
      expect(parseRenameProjectRequest(value)).toBeNull();
    }
    expect(parseDeleteProjectRequest({ projectId: 'p_alpha' })).toEqual({
      projectId: 'p_alpha',
    });
    for (const value of [null, {}, { projectId: '' }, { projectId: 7 }]) {
      expect(parseDeleteProjectRequest(value)).toBeNull();
    }
  });

  it('validates Session move requests including Ungrouped', () => {
    expect(parseMoveSessionRequest({ sessionId: 'a1', projectId: 'p_alpha' })).toEqual({
      sessionId: 'a1',
      projectId: 'p_alpha',
    });
    expect(parseMoveSessionRequest({ sessionId: 'a1', projectId: null })).toEqual({
      sessionId: 'a1',
      projectId: null,
    });
    for (const value of [
      null,
      {},
      { sessionId: '', projectId: 'p_alpha' },
      { sessionId: 'a1' },
      { sessionId: 'a1', projectId: '' },
      { sessionId: 'a1', projectId: 7 },
    ]) {
      expect(parseMoveSessionRequest(value)).toBeNull();
    }
  });

  it('parses Project records with notes and rejects malformed ones', () => {
    expect(parseProjectRecord({ id: 'p_alpha', name: '  Alpha  ', notes: '' })).toEqual({
      id: 'p_alpha',
      name: 'Alpha',
      notes: '',
      archived: false,
      directory: null,
      branch: null,
      initialRepoPaths: [],
    });
    expect(
      parseProjectRecord({ id: 'p_alpha', name: 'Alpha', notes: 'Line one\nLine two' }),
    ).toEqual({
      id: 'p_alpha',
      name: 'Alpha',
      notes: 'Line one\nLine two',
      archived: false,
      directory: null,
      branch: null,
      initialRepoPaths: [],
    });
    expect(parseProjectRecord({ id: 'p_alpha', name: 'Alpha', notes: '', archived: true })).toEqual(
      {
        id: 'p_alpha',
        name: 'Alpha',
        notes: '',
        archived: true,
        directory: null,
        branch: null,
        initialRepoPaths: [],
      },
    );
    for (const value of [
      null,
      {},
      { id: '', name: 'Alpha', notes: '' },
      { id: 'p', name: ' ', notes: '' },
      { id: 7, name: 'A', notes: '' },
      { id: 'p', name: 'Alpha' },
      { id: 'p', name: 'Alpha', notes: null },
      { id: 'p', name: 'Alpha', notes: 7 },
      { id: 'p', name: 'Alpha', notes: '', archived: 'yes' },
    ]) {
      expect(parseProjectRecord(value)).toBeNull();
    }
  });

  it('validates Project Note save requests including empty and multiline notes', () => {
    expect(parseSaveProjectNoteRequest({ projectId: 'p_alpha', notes: '' })).toEqual({
      projectId: 'p_alpha',
      notes: '',
    });
    expect(
      parseSaveProjectNoteRequest({ projectId: 'p_alpha', notes: 'Line one\nLine two' }),
    ).toEqual({
      projectId: 'p_alpha',
      notes: 'Line one\nLine two',
    });
    for (const value of [
      null,
      undefined,
      {},
      { projectId: '', notes: 'Hi' },
      { projectId: 7, notes: 'Hi' },
      { projectId: 'p_alpha' },
      { projectId: 'p_alpha', notes: null },
      { projectId: 'p_alpha', notes: 7 },
    ]) {
      expect(parseSaveProjectNoteRequest(value)).toBeNull();
    }
  });
});

describe('remove queued message payload', () => {
  it('accepts a session-scoped queued message target', () => {
    expect(
      parseRemoveQueuedMessage({
        sessionId: 'a1',
        kind: 'followUp',
        index: 1,
        text: 'middle',
      }),
    ).toEqual({ sessionId: 'a1', kind: 'followUp', index: 1, text: 'middle' });
    expect(
      parseRemoveQueuedMessage({ sessionId: 'a1', kind: 'steering', index: 0, text: 'now' }),
    ).toEqual({ sessionId: 'a1', kind: 'steering', index: 0, text: 'now' });
  });

  it('rejects malformed targets', () => {
    for (const value of [
      null,
      undefined,
      [],
      {},
      { sessionId: '', kind: 'followUp', index: 0, text: 'x' },
      { sessionId: 'a1', kind: 'other', index: 0, text: 'x' },
      { sessionId: 'a1', kind: 'followUp', index: -1, text: 'x' },
      { sessionId: 'a1', kind: 'followUp', index: 1.5, text: 'x' },
      { sessionId: 'a1', kind: 'followUp', index: 0, text: '' },
      { sessionId: 'a1', kind: 'followUp', index: 0, text: 7 },
    ]) {
      expect(parseRemoveQueuedMessage(value)).toBeNull();
    }
  });
});

describe('session rename payload', () => {
  it('normalizes the title of a valid rename request', () => {
    expect(parseSessionRenameRequest({ sessionId: 'a1', title: '  Release   notes  ' })).toEqual({
      sessionId: 'a1',
      title: 'Release notes',
    });
    const limitName = 'x'.repeat(60);
    expect(parseSessionRenameRequest({ sessionId: 'a1', title: limitName })?.title).toBe(limitName);
  });

  it('rejects malformed, empty and over-limit rename requests', () => {
    for (const value of [
      null,
      undefined,
      'a1',
      42,
      [],
      {},
      { sessionId: '', title: 'Valid name' },
      { sessionId: 7, title: 'Valid name' },
      { title: 'Valid name' },
      { sessionId: 'a1' },
      { sessionId: 'a1', title: '' },
      { sessionId: 'a1', title: '   \n\t ' },
      { sessionId: 'a1', title: 7 },
      { sessionId: 'a1', title: 'x'.repeat(61) },
    ]) {
      expect(parseSessionRenameRequest(value)).toBeNull();
    }
  });
});

describe('catalog queue snapshot', () => {
  const snapshot = {
    projects: [
      {
        id: 'p_alpha',
        name: 'Alpha',
        notes: 'Alpha note',
        archived: false,
        directory: null,
        branch: null,
        initialRepoPaths: [],
      },
    ],
    focusedSessionId: null,
    selectedProjectId: null,
    lastWorkingDirectory: null,
  };

  it('parses a Session queue and rejects malformed queue entries', () => {
    const session = {
      id: 'a1',
      path: '/pi/a1.jsonl',
      workingDirectory: '/work/alpha',
      projectId: 'p_alpha',
      title: 'Alpha work',
      modifiedAt: '2025-01-02T00:00:00.000Z',
      archived: false,
      running: true,
      generating: true,
      queue: { steering: ['now'], followUp: ['later'] },
    };
    expect(parseCatalogSnapshot({ ...snapshot, sessions: [session] })).toEqual({
      ...snapshot,
      sessions: [session],
    });
    expect(
      parseCatalogSnapshot({
        ...snapshot,
        sessions: [{ ...session, queue: { steering: 'nope', followUp: [] } }],
      }),
    ).toBeNull();
  });
});

describe('session terminal payload validators', () => {
  it('parses session-tagged terminal input and output payloads', () => {
    expect(parseSessionTerminalInput({ sessionId: 'a1', data: 'ls\r' })).toEqual({
      sessionId: 'a1',
      data: 'ls\r',
    });
    expect(parseSessionTerminalOutput({ sessionId: 'a1', data: '' })).toEqual({
      sessionId: 'a1',
      data: '',
    });
    for (const value of [
      null,
      undefined,
      'a1',
      [],
      {},
      { sessionId: '', data: 'x' },
      { sessionId: 'a1', data: '' },
      { sessionId: 'a1', data: 7 },
      { sessionId: 7, data: 'x' },
    ]) {
      expect(parseSessionTerminalInput(value)).toBeNull();
    }
    for (const value of [
      null,
      undefined,
      {},
      { sessionId: '', data: 'x' },
      { sessionId: 'a1' },
      { sessionId: 'a1', data: null },
    ]) {
      expect(parseSessionTerminalOutput(value)).toBeNull();
    }
  });

  it('parses session-tagged terminal sizes', () => {
    expect(parseSessionTerminalSize({ sessionId: 'a1', size: { cols: 80, rows: 24 } })).toEqual({
      sessionId: 'a1',
      size: { cols: 80, rows: 24 },
    });
    for (const value of [
      null,
      undefined,
      {},
      { sessionId: '', size: { cols: 80, rows: 24 } },
      { sessionId: 'a1', size: { cols: 0, rows: 24 } },
      { sessionId: 'a1', size: null },
      { sessionId: 'a1' },
    ]) {
      expect(parseSessionTerminalSize(value)).toBeNull();
    }
  });

  it('accepts runtime indicator flags on Session summaries', () => {
    const base = {
      id: 'a1',
      path: '/pi/a1.jsonl',
      workingDirectory: '/work/alpha',
      projectId: null,
      title: 'Alpha work',
      modifiedAt: '2025-01-02T00:00:00.000Z',
      archived: false,
    };
    const snapshot = {
      projects: [],
      focusedSessionId: null,
      selectedProjectId: null,
      lastWorkingDirectory: null,
    };
    expect(
      parseCatalogSnapshot({
        ...snapshot,
        sessions: [{ ...base, running: true, generating: true, unread: true, error: 'boom' }],
      })?.sessions[0],
    ).toEqual({ ...base, running: true, generating: true, unread: true, error: 'boom' });
    expect(
      parseCatalogSnapshot({ ...snapshot, sessions: [{ ...base, running: 'yes' }] }),
    ).toBeNull();
    expect(parseCatalogSnapshot({ ...snapshot, sessions: [{ ...base, error: 42 }] })).toBeNull();
  });
});

describe('Session pending Questionnaire overlay', () => {
  const base = {
    id: 'a1',
    path: '/pi/a1.jsonl',
    workingDirectory: '/work/alpha',
    projectId: null,
    title: 'Alpha work',
    modifiedAt: '2025-01-02T00:00:00.000Z',
    archived: false,
  };
  const snapshot = {
    projects: [],
    focusedSessionId: null,
    selectedProjectId: null,
    lastWorkingDirectory: null,
  };
  const pendingQuestionnaire = {
    id: 'q-1',
    context: 'We need to lock down the schema.',
    questions: [
      { prompt: 'Which database should we use?', recommendation: 'PostgreSQL' },
      { prompt: 'Which deployment target?' },
    ],
    createdAt: '2026-12-30T10:00:00.000Z',
  };

  it('accepts a valid pending Questionnaire overlay on Session summaries', () => {
    expect(
      parseCatalogSnapshot({
        ...snapshot,
        sessions: [{ ...base, pendingQuestionnaire }],
      })?.sessions[0],
    ).toEqual({ ...base, pendingQuestionnaire });
  });

  it('rejects malformed pending Questionnaire overlays', () => {
    for (const value of [
      null,
      'q-1',
      [],
      {},
      { ...pendingQuestionnaire, id: '' },
      { ...pendingQuestionnaire, id: 7 },
      { ...pendingQuestionnaire, createdAt: '' },
      { ...pendingQuestionnaire, context: '   ' },
      { ...pendingQuestionnaire, context: 7 },
      { ...pendingQuestionnaire, questions: 'nope' },
      { ...pendingQuestionnaire, questions: [] },
      { ...pendingQuestionnaire, questions: [{ prompt: 'Only one?' }] },
      {
        ...pendingQuestionnaire,
        questions: [{ prompt: 'First?' }, { prompt: '   ' }],
      },
      {
        ...pendingQuestionnaire,
        questions: [{ prompt: 'First?' }, { prompt: 'Second?', recommendation: '   ' }],
      },
    ]) {
      expect(
        parseCatalogSnapshot({
          ...snapshot,
          sessions: [{ ...base, pendingQuestionnaire: value }],
        }),
      ).toBeNull();
    }
  });
});

describe('Draft Session payload validators', () => {
  it('validates Draft prepare requests and command response lists', () => {
    expect(parseDraftPrepareRequest({ workingDirectory: null })).toEqual({
      workingDirectory: null,
    });
    expect(
      parseDraftPrepareRequest({
        workingDirectory: ' /work/alpha// ',
        targetProjectId: 'p_alpha',
      }),
    ).toEqual({ workingDirectory: '/work/alpha', targetProjectId: 'p_alpha' });
    expect(parseDraftPrepareRequest({ workingDirectory: '   ', targetProjectId: null })).toEqual({
      workingDirectory: null,
    });
    for (const value of [
      null,
      undefined,
      7,
      true,
      [],
      {},
      ' /work/alpha// ',
      { workingDirectory: 7 },
      { workingDirectory: '/work/alpha', targetProjectId: '' },
      { workingDirectory: '/work/alpha', targetProjectId: 7 },
    ]) {
      expect(parseDraftPrepareRequest(value)).toBeNull();
    }

    expect(parseDraftCommandsResponse([{ name: 'model' }])).toEqual([{ name: 'model' }]);
    expect(parseDraftCommandsResponse([])).toEqual([]);
    expect(parseDraftCommandsResponse(null)).toBeNull();
    expect(parseDraftCommandsResponse([{ name: '' }])).toBeNull();
  });

  it('validates Working Directory picker requests and chosen paths', () => {
    expect(parseChooseWorkingDirectoryRequest({})).toEqual({});
    expect(parseChooseWorkingDirectoryRequest({ defaultPath: '/work/alpha' })).toEqual({
      defaultPath: '/work/alpha',
    });
    for (const value of [
      null,
      undefined,
      'path',
      [],
      { defaultPath: '' },
      { defaultPath: 7 },
      { defaultPath: null },
    ]) {
      expect(parseChooseWorkingDirectoryRequest(value)).toBeNull();
    }

    expect(parseWorkingDirectoryPick('/work/alpha')).toBe('/work/alpha');
    expect(parseWorkingDirectoryPick(null)).toBeNull();
    for (const value of [undefined, '', 7, {}, ['/work']]) {
      expect(parseWorkingDirectoryPick(value)).toBeNull();
    }
  });

  it('rejects Draft sends without a Working Directory or with a whitespace-only prompt', () => {
    expect(
      parseDraftSendRequest({
        workingDirectory: ' /work/new ',
        prompt: '  Fix the tests  ',
        targetProjectId: 'p_alpha',
      }),
    ).toEqual({
      workingDirectory: '/work/new',
      prompt: 'Fix the tests',
      targetProjectId: 'p_alpha',
    });
    expect(
      parseDraftSendRequest({ workingDirectory: '/work/new', prompt: 'line one\nline two' }),
    ).toEqual({ workingDirectory: '/work/new', prompt: 'line one\nline two' });

    for (const value of [
      null,
      undefined,
      'draft',
      [],
      {},
      { workingDirectory: '', prompt: 'Fix it' },
      { workingDirectory: '   ', prompt: 'Fix it' },
      { workingDirectory: '/work/new', prompt: '' },
      { workingDirectory: '/work/new', prompt: '   \n\t ' },
      { workingDirectory: '/work/new', prompt: 7 },
      { workingDirectory: 7, prompt: 'Fix it' },
      { workingDirectory: '/work/new', prompt: 'Fix it', targetProjectId: '' },
      { workingDirectory: '/work/new', prompt: 'Fix it', targetProjectId: 7 },
      { directory: '/work/new', prompt: 'Fix it' },
    ]) {
      expect(parseDraftSendRequest(value)).toBeNull();
    }
  });

  it('parses Draft send results', () => {
    expect(parseDraftSendResult({ ok: true, sessionId: 'a1' })).toEqual({
      ok: true,
      sessionId: 'a1',
    });
    expect(parseDraftSendResult({ ok: false, error: 'missing' })).toEqual({
      ok: false,
      error: 'missing',
    });
    for (const value of [
      null,
      undefined,
      'ok',
      [],
      { ok: true },
      { ok: true, sessionId: '' },
      { ok: false },
      { ok: false, error: '' },
      { ok: false, error: 7 },
      { ok: 'yes', sessionId: 'a1' },
    ]) {
      expect(parseDraftSendResult(value)).toBeNull();
    }
  });
});

describe('Artifact payload validators', () => {
  const artifact = {
    kind: 'link',
    title: 'Checkout flow prototype',
    ref: 'http://localhost:5173/checkout',
    description: 'Local prototype',
  };

  it('accepts a session-scoped published Artifact', () => {
    expect(parseSessionArtifact({ sessionId: 'a1', artifact })).toEqual({
      sessionId: 'a1',
      artifact,
    });
    expect(
      parseSessionArtifact({
        sessionId: 'b1',
        artifact: { kind: 'file', title: 'Report', ref: '/work/beta/report.csv' },
      }),
    ).toEqual({
      sessionId: 'b1',
      artifact: { kind: 'file', title: 'Report', ref: '/work/beta/report.csv' },
    });
  });

  it('rejects malformed published Artifact payloads', () => {
    for (const value of [
      null,
      undefined,
      'artifact',
      [],
      {},
      { sessionId: '', artifact },
      { sessionId: 'a1' },
      { sessionId: 'a1', artifact: { ...artifact, kind: 'video' } },
      { sessionId: 'a1', artifact: { ...artifact, ref: 'reports/report.csv' } },
      { sessionId: 'a1', artifact: { ...artifact, title: '' } },
    ]) {
      expect(parseSessionArtifact(value)).toBeNull();
    }
  });

  it('parses Artifact snapshots and drops malformed entries', () => {
    const link = {
      kind: 'link',
      title: 'Prototype',
      ref: 'http://localhost:5173/checkout',
    };
    const image = { kind: 'image', title: 'Hero', ref: '/work/alpha/hero.png' };

    expect(parseArtifactSnapshot({ sessions: { a1: [link, image], b1: [] } })).toEqual({
      sessions: { a1: [link, image] },
    });
    expect(
      parseArtifactSnapshot({
        sessions: {
          a1: [link, link, { kind: 'video', title: 'Clip', ref: '/work/clip.mp4' }, image],
          '': [image],
          b1: 'nope',
        },
      }),
    ).toEqual({ sessions: { a1: [link, image] } });
    for (const value of [null, [], 'snap', {}, { sessions: [] }]) {
      expect(parseArtifactSnapshot(value)).toBeNull();
    }
  });

  it('validates open-Artifact requests per kind', () => {
    expect(parseOpenArtifactRequest({ kind: 'link', ref: 'https://example.dev/pr-1' })).toEqual({
      kind: 'link',
      ref: 'https://example.dev/pr-1',
    });
    expect(parseOpenArtifactRequest({ kind: 'image', ref: '/work/alpha/hero.png' })).toEqual({
      kind: 'image',
      ref: '/work/alpha/hero.png',
    });
    expect(parseOpenArtifactRequest({ kind: 'file', ref: '/work/alpha/report.csv' })).toEqual({
      kind: 'file',
      ref: '/work/alpha/report.csv',
    });
    for (const value of [
      null,
      undefined,
      'open',
      [],
      {},
      { kind: 'video', ref: '/work/clip.mp4' },
      { kind: 'link', ref: '/work/preview.html' },
      { kind: 'link', ref: 'file:///work/preview.html' },
      { kind: 'file', ref: 'reports/report.csv' },
      { kind: 'image', ref: 'https://example.dev/hero.png' },
      { kind: 'file', ref: '' },
      { kind: 'file', ref: 7 },
    ]) {
      expect(parseOpenArtifactRequest(value)).toBeNull();
    }
  });

  it('parses open-Artifact results', () => {
    expect(parseOpenArtifactResult({ ok: true })).toEqual({ ok: true });
    expect(parseOpenArtifactResult({ ok: true, error: 'ignored' })).toEqual({ ok: true });
    expect(parseOpenArtifactResult({ ok: false, error: 'file not found' })).toEqual({
      ok: false,
      error: 'file not found',
    });
    for (const value of [
      null,
      undefined,
      'ok',
      [],
      { ok: false },
      { ok: false, error: '' },
      { ok: false, error: 7 },
      { ok: 'yes' },
    ]) {
      expect(parseOpenArtifactResult(value)).toBeNull();
    }
  });
});

describe('Sandbox terminate contract', () => {
  it('accepts a Sandbox Name with an optional linked Session id', () => {
    expect(parseSandboxTerminateRequest({ sandboxName: 'demo-aaaaaa', sessionId: 's1' })).toEqual({
      sandboxName: 'demo-aaaaaa',
      sessionId: 's1',
    });
    expect(parseSandboxTerminateRequest({ sandboxName: 'stray-bbb', sessionId: null })).toEqual({
      sandboxName: 'stray-bbb',
      sessionId: null,
    });
    expect(parseSandboxTerminateRequest({ sandboxName: 'stray-bbb' })).toEqual({
      sandboxName: 'stray-bbb',
      sessionId: null,
    });
  });

  it('rejects malformed requests and results', () => {
    expect(parseSandboxTerminateRequest(null)).toBeNull();
    expect(parseSandboxTerminateRequest({ sandboxName: 'Bad Name' })).toBeNull();
    expect(parseSandboxTerminateRequest({ sandboxName: '', sessionId: 's1' })).toBeNull();
    expect(parseSandboxTerminateRequest({ sandboxName: 'demo-aaaaaa', sessionId: 7 })).toBeNull();
    expect(parseSandboxTerminateResult({ ok: true })).toEqual({ ok: true });
    expect(parseSandboxTerminateResult({ ok: false, error: 'Harness is not reachable' })).toEqual({
      ok: false,
      error: 'Harness is not reachable',
    });
    expect(parseSandboxTerminateResult({ ok: false, error: '' })).toBeNull();
    expect(parseSandboxTerminateResult('nope')).toBeNull();
  });
});

describe('Sandbox snapshot operation nullability', () => {
  const observation = {
    name: 'demo-aaaaaa',
    state: 'live',
    podmanState: 'running',
    containerId: 'abc123',
    nestedReady: true,
    repoMount: '/home/tester/demo',
    outbox: '/home/tester/.cache/kde-sandbox/demo-aaaaaa/out',
    size: '1280x800',
    createdAt: '2026-12-27T10:00:00.000Z',
    runtimeStateDir: '/run/user/1000/kde-sandbox/demo-aaaaaa',
  };

  const snapshot = (operations: readonly unknown[]) => ({
    inventory: { available: true, reason: null, sandboxes: [observation] },
    drmAvailable: true,
    drmReason: null,
    harnessAvailable: true,
    refreshedAt: '2026-12-27T10:00:00.000Z',
    attachments: [],
    operations,
    draftSandboxes: [],
  });

  it('accepts a null Session only for termination operations', () => {
    expect(
      parseSandboxSnapshot(
        snapshot([
          { sandboxName: 'demo-aaaaaa', sessionId: null, phase: 'terminating', error: null },
        ]),
      )?.operations,
    ).toEqual([{ sandboxName: 'demo-aaaaaa', sessionId: null, phase: 'terminating', error: null }]);
    expect(
      parseSandboxSnapshot(
        snapshot([
          { sandboxName: 'demo-aaaaaa', sessionId: null, phase: 'terminate-failed', error: 'boom' },
        ]),
      )?.operations,
    ).toEqual([
      { sandboxName: 'demo-aaaaaa', sessionId: null, phase: 'terminate-failed', error: 'boom' },
    ]);
  });

  it('rejects a null Session on start operations', () => {
    for (const phase of ['starting', 'building', 'failed']) {
      expect(
        parseSandboxSnapshot(
          snapshot([{ sandboxName: 'demo-aaaaaa', sessionId: null, phase, error: null }]),
        ),
      ).toBeNull();
    }
    expect(
      parseSandboxSnapshot(
        snapshot([
          { sandboxName: 'demo-aaaaaa', sessionId: '', phase: 'terminating', error: null },
        ]),
      ),
    ).toBeNull();
  });
});

describe('Draft Sandbox IPC payload validators', () => {
  it('parses Draft send requests with an optional Draft identity', () => {
    expect(
      parseDraftSendRequest({
        workingDirectory: '/work/new',
        prompt: 'Fix it',
        draftId: 'draft-1',
      }),
    ).toEqual({
      workingDirectory: '/work/new',
      prompt: 'Fix it',
      draftId: 'draft-1',
    });
    expect(
      parseDraftSendRequest({
        workingDirectory: '/work/new',
        prompt: 'Fix it',
        draftId: null,
      }),
    ).toEqual({ workingDirectory: '/work/new', prompt: 'Fix it' });
    for (const draftId of ['', '   ', 7, {}]) {
      expect(
        parseDraftSendRequest({
          workingDirectory: '/work/new',
          prompt: 'Fix it',
          draftId,
        }),
      ).toBeNull();
    }
  });

  it('validates Draft Sandbox start, retry and drop requests', () => {
    expect(
      parseDraftSandboxStartRequest({
        draftId: 'draft-1',
        workingDirectory: ' /work/new ',
      }),
    ).toEqual({ draftId: 'draft-1', workingDirectory: '/work/new' });
    expect(parseDraftSandboxStartRequest({ draftId: 'draft-1', workingDirectory: null })).toEqual({
      draftId: 'draft-1',
      workingDirectory: null,
    });
    for (const value of [
      null,
      'draft-1',
      [],
      {},
      { draftId: '', workingDirectory: '/work/new' },
      { draftId: 7, workingDirectory: '/work/new' },
      { draftId: 'draft-1', workingDirectory: 7 },
    ]) {
      expect(parseDraftSandboxStartRequest(value)).toBeNull();
    }
    expect(parseDraftSandboxRetryRequest({ draftId: 'draft-1' })).toEqual({ draftId: 'draft-1' });
    expect(parseDraftSandboxDropRequest({ draftId: 'draft-1' })).toEqual({ draftId: 'draft-1' });
    for (const value of [null, {}, { draftId: '' }, { draftId: 7 }]) {
      expect(parseDraftSandboxRetryRequest(value)).toBeNull();
      expect(parseDraftSandboxDropRequest(value)).toBeNull();
    }
    expect(parseDraftSandboxDropResult(true)).toBe(true);
    expect(parseDraftSandboxDropResult('true')).toBe(false);
  });

  it('round-trips draft Sandbox statuses and Harness availability in snapshots', () => {
    const snapshot = {
      inventory: { available: true, reason: null, sandboxes: [] },
      drmAvailable: true,
      drmReason: null,
      harnessAvailable: false,
      refreshedAt: '2026-12-27T10:00:00.000Z',
      attachments: [],
      operations: [],
      draftSandboxes: [
        {
          draftId: 'draft-1',
          workingDirectory: '/home/tester/demo',
          sandboxName: 'demo-aaaaaa',
          state: 'starting',
          building: true,
          error: null,
        },
        {
          draftId: 'draft-1',
          workingDirectory: '/home/tester/demo',
          sandboxName: 'demo-aaaaaaa',
          state: 'failed',
          building: false,
          error: 'boom',
        },
      ],
    };
    expect(parseSandboxSnapshot(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot);
    expect(parseSandboxSnapshot({ ...snapshot, harnessAvailable: 'yes' })).toBeNull();
    expect(
      parseSandboxSnapshot({
        ...snapshot,
        draftSandboxes: [{ ...snapshot.draftSandboxes[0], sandboxName: 'Bad Name' }],
      }),
    ).toBeNull();
    expect(
      parseSandboxSnapshot({
        ...snapshot,
        draftSandboxes: [{ ...snapshot.draftSandboxes[0], state: 'stopped' }],
      }),
    ).toBeNull();
  });
});

describe('Questionnaire IPC payload validators', () => {
  const pendingRecord = {
    id: 'q-1',
    status: 'Pending',
    questions: [{ prompt: 'First?' }, { prompt: 'Second?', recommendation: 'Recommended' }],
    createdAt: '2026-12-30T10:00:00.000Z',
  };
  const answeredRecord = {
    id: 'q-2',
    status: 'Answered',
    questions: [
      { prompt: 'First?', answer: 'A' },
      { prompt: 'Second?', answer: '' },
    ],
    remarks: 'Ready',
    createdAt: '2026-12-30T09:00:00.000Z',
    resolvedAt: '2026-12-30T09:05:00.000Z',
  };

  it('parses snapshot requests and rejects empty or malformed session ids', () => {
    expect(parseQuestionnaireSnapshotRequest({ sessionId: 's1' })).toEqual({ sessionId: 's1' });
    for (const value of [null, undefined, 's1', [], {}, { sessionId: '' }, { sessionId: 7 }]) {
      expect(parseQuestionnaireSnapshotRequest(value)).toBeNull();
    }
  });

  it('parses snapshots with Pending and resolved records preserved', () => {
    expect(EMPTY_QUESTIONNAIRE_SNAPSHOT).toEqual({ sessionId: '', records: [] });
    expect(
      parseQuestionnaireSnapshot({ sessionId: 's1', records: [pendingRecord, answeredRecord] }),
    ).toEqual({ sessionId: 's1', records: [pendingRecord, answeredRecord] });
    expect(parseQuestionnaireSnapshot({ sessionId: 's1', records: [] })).toEqual({
      sessionId: 's1',
      records: [],
    });
  });

  it('rejects malformed snapshots when any record is invalid', () => {
    for (const value of [
      null,
      undefined,
      [],
      'snapshot',
      {},
      { sessionId: '', records: [] },
      { sessionId: 's1', records: 'nope' },
      { sessionId: 's1' },
    ]) {
      expect(parseQuestionnaireSnapshot(value)).toBeNull();
    }
    expect(
      parseQuestionnaireSnapshot({
        sessionId: 's1',
        records: [pendingRecord, { id: 'bad', status: 'Pending?' }],
      }),
    ).toBeNull();
    expect(
      parseQuestionnaireSnapshot({
        sessionId: 's1',
        records: [pendingRecord, { ...pendingRecord, questions: [] }],
      }),
    ).toBeNull();
    expect(parseQuestionnaireSnapshot({ sessionId: 's1', records: ['not-a-record'] })).toBeNull();
  });

  it('parses Questionnaire submit requests and enforces answer and remarks limits', () => {
    expect(
      parseQuestionnaireSubmitRequest({
        sessionId: 's1',
        id: 'q-1',
        answers: ['PostgreSQL', ''],
        remarks: 'Ready when you are',
      }),
    ).toEqual({
      sessionId: 's1',
      id: 'q-1',
      answers: ['PostgreSQL', ''],
      remarks: 'Ready when you are',
    });
    expect(
      parseQuestionnaireSubmitRequest({ sessionId: 's1', id: 'q-1', answers: [], remarks: '' }),
    ).toEqual({ sessionId: 's1', id: 'q-1', answers: [], remarks: '' });

    const twentyAnswers = Array.from({ length: 20 }, (_, index) => `answer-${String(index)}`);
    expect(
      parseQuestionnaireSubmitRequest({
        sessionId: 's1',
        id: 'q-1',
        answers: twentyAnswers,
        remarks: 'r'.repeat(20000),
      }),
    ).not.toBeNull();
    expect(
      parseQuestionnaireSubmitRequest({
        sessionId: 's1',
        id: 'q-1',
        answers: ['a'.repeat(20000)],
        remarks: '',
      }),
    ).not.toBeNull();

    const base = { sessionId: 's1', id: 'q-1', answers: ['A'], remarks: '' };
    for (const value of [
      null,
      undefined,
      [],
      'submit',
      {},
      { ...base, sessionId: '' },
      { ...base, sessionId: 7 },
      { ...base, id: '' },
      { ...base, id: 7 },
      { ...base, answers: 'nope' },
      { ...base, answers: [7] },
      { ...base, answers: ['ok', null] },
      { ...base, answers: [...twentyAnswers, 'one-too-many'] },
      { ...base, answers: ['a'.repeat(20001)] },
      { ...base, remarks: undefined },
      { ...base, remarks: 7 },
      { ...base, remarks: 'r'.repeat(20001) },
    ]) {
      expect(parseQuestionnaireSubmitRequest(value)).toBeNull();
    }
  });

  it('validates Questionnaire dismiss requests', () => {
    expect(parseQuestionnaireDismissRequest({ sessionId: 's1', id: 'q-1' })).toEqual({
      sessionId: 's1',
      id: 'q-1',
    });
    for (const value of [
      null,
      undefined,
      's1',
      [],
      {},
      { sessionId: '', id: 'q-1' },
      { sessionId: 's1', id: '' },
      { sessionId: 's1', id: 7 },
      { sessionId: 7, id: 'q-1' },
    ]) {
      expect(parseQuestionnaireDismissRequest(value)).toBeNull();
    }
  });
});

describe('Project archive IPC payloads', () => {
  it('exposes distinct archive and unarchive Project channels', () => {
    expect(IPC_CHANNELS.catalogArchiveProject).toBe('catalog:archive-project');
    expect(IPC_CHANNELS.catalogUnarchiveProject).toBe('catalog:unarchive-project');
  });

  it('parses and rejects archive and unarchive Project identifiers', () => {
    expect(parseArchiveProjectRequest({ projectId: 'p_alpha' })).toEqual({ projectId: 'p_alpha' });
    expect(parseUnarchiveProjectRequest({ projectId: 'p_alpha' })).toEqual({
      projectId: 'p_alpha',
    });
    for (const value of [null, undefined, {}, { projectId: '' }, { projectId: 7 }]) {
      expect(parseArchiveProjectRequest(value)).toBeNull();
      expect(parseUnarchiveProjectRequest(value)).toBeNull();
    }
  });
});

describe('Conversation IPC payloads', () => {
  it('exposes distinct Conversation snapshot, change and send channels', () => {
    expect(IPC_CHANNELS.conversationSnapshot).toBe('conversation:snapshot');
    expect(IPC_CHANNELS.conversationChanged).toBe('conversation:changed');
    expect(IPC_CHANNELS.conversationSend).toBe('conversation:send');
    expect(EMPTY_CONVERSATION_SNAPSHOT).toEqual({
      sessionId: '',
      entries: [],
      pendingQuestionnaire: null,
      pendingRetro: null,
      meter: null,
      working: false,
      legacyTurns: [],
      legacy: false,
    });
  });

  it('parses Conversation snapshot requests', () => {
    expect(parseConversationSnapshotRequest({ sessionId: 's1' })).toEqual({ sessionId: 's1' });
    for (const value of [null, undefined, 's1', [], {}, { sessionId: '' }, { sessionId: 7 }]) {
      expect(parseConversationSnapshotRequest(value)).toBeNull();
    }
  });

  it('parses Conversation send requests and enforces trimmed text and mode limits', () => {
    expect(
      parseConversationSendRequest({ sessionId: 's1', text: '  Hello  ', mode: 'send' }),
    ).toEqual({ sessionId: 's1', text: 'Hello', mode: 'send' });
    for (const mode of ['send', 'queue', 'steer']) {
      expect(parseConversationSendRequest({ sessionId: 's1', text: 'Hello', mode })).not.toBeNull();
    }
    const base = { sessionId: 's1', text: 'Hello', mode: 'send' };
    for (const value of [
      null,
      undefined,
      'send',
      [],
      {},
      { ...base, sessionId: '' },
      { ...base, sessionId: 7 },
      { ...base, text: '   ' },
      { ...base, text: 7 },
      { ...base, text: 'x'.repeat(8001) },
      { ...base, mode: 'other' },
      { ...base, mode: undefined },
      { sessionId: 's1', text: 'Hello' },
    ]) {
      expect(parseConversationSendRequest(value)).toBeNull();
    }
  });

  it('re-exports the shared Conversation snapshot parser', () => {
    const snapshot = {
      sessionId: 's1',
      entries: [
        {
          id: 'm-1',
          kind: 'agentMessage',
          text: 'Hello',
          createdAt: '2026-12-30T10:00:00.000Z',
        },
      ],
      pendingQuestionnaire: null,
      pendingRetro: null,
      meter: {
        contextTokens: 38200,
        contextWindow: 200000,
        contextPercent: 19.1,
        sessionTokens: 1234,
      },
      working: true,
      legacyTurns: [],
      legacy: false,
    };
    expect(parseConversationSnapshot(snapshot)).toEqual(snapshot);
    expect(parseConversationSnapshot({ sessionId: '', entries: [] })).not.toBeNull();
    for (const value of [
      null,
      undefined,
      {},
      { sessionId: 's1' },
      { sessionId: 's1', entries: [{}] },
    ]) {
      expect(parseConversationSnapshot(value)).toBeNull();
    }
  });
});

describe('Skills bridge payloads', () => {
  const overview = {
    preferences: { order: 'commands', window: 'all', disabledSkills: ['grill'] },
    skills: [
      {
        name: 'grill',
        description: 'Grill the docs',
        filePath: '/agent/skills/grill/SKILL.md',
        baseDir: '/agent/skills/grill',
        sourceKind: 'user',
        disableModelInvocation: false,
      },
      {
        name: 'deploy',
        description: 'Deploy app',
        filePath: '/work/acme/.pi/skills/deploy/SKILL.md',
        baseDir: '/work/acme/.pi/skills/deploy',
        sourceKind: 'project',
        projectName: 'Acme',
        projectDirectory: '/work/acme',
      },
    ],
    commands: [
      {
        name: 'model',
        description: 'Select model',
        argumentHint: '<provider/model>',
        commandType: 'builtin',
      },
    ],
    counts: {
      grill: {
        last30: { explicit: 1, agentLoaded: 2 },
        allTime: { explicit: 3, agentLoaded: 4 },
      },
    },
  };

  it('parses valid overviews and rejects malformed sections', () => {
    expect(parseSkillsOverview(overview)).toEqual(overview);
    expect(EMPTY_SKILLS_OVERVIEW).toEqual({
      preferences: { order: 'skills', window: '30d', disabledSkills: [] },
      skills: [],
      commands: [],
      counts: {},
    });
    const invalid = [
      null,
      undefined,
      [],
      {},
      { ...overview, preferences: null },
      { ...overview, preferences: { ...overview.preferences, order: 'other' } },
      { ...overview, preferences: { ...overview.preferences, window: '7d' } },
      { ...overview, preferences: { ...overview.preferences, disabledSkills: ['ok', 1] } },
      { ...overview, skills: null },
      { ...overview, skills: [{ ...overview.skills[0], sourceKind: 'temporary' }] },
      { ...overview, skills: [{ ...overview.skills[0], disableModelInvocation: 'yes' }] },
      { ...overview, commands: [{ name: 'model', commandType: 'skill' }] },
      { ...overview, commands: [{ name: 'model', commandType: 'builtin', description: 7 }] },
      { ...overview, counts: null },
      { ...overview, counts: { grill: { last30: { explicit: 1, agentLoaded: 2 } } } },
      {
        ...overview,
        counts: {
          grill: {
            last30: { explicit: -1, agentLoaded: 0 },
            allTime: { explicit: 0, agentLoaded: 0 },
          },
        },
      },
    ];
    for (const value of invalid) {
      expect(parseSkillsOverview(value)).toBeNull();
    }
  });

  it('parses preference updates with validated discriminants', () => {
    expect(parseSkillsPreferencesUpdate({ type: 'order', order: 'skills' })).toEqual({
      type: 'order',
      order: 'skills',
    });
    expect(parseSkillsPreferencesUpdate({ type: 'window', window: '30d' })).toEqual({
      type: 'window',
      window: '30d',
    });
    expect(parseSkillsPreferencesUpdate({ type: 'toggle', name: 'grill', enabled: false })).toEqual(
      {
        type: 'toggle',
        name: 'grill',
        enabled: false,
      },
    );
    expect(
      parseSkillsPreferencesUpdate({ type: 'disabled-skills', disabledSkills: ['grill'] }),
    ).toEqual({ type: 'disabled-skills', disabledSkills: ['grill'] });
    for (const value of [
      null,
      undefined,
      [],
      {},
      { type: 'order', order: 'other' },
      { type: 'window', window: 'other' },
      { type: 'toggle', name: '', enabled: true },
      { type: 'toggle', name: 'grill', enabled: 'yes' },
      { type: 'disabled-skills', disabledSkills: 'grill' },
      { type: 'disabled-skills', disabledSkills: ['grill', 1] },
      { type: 'unknown' },
    ]) {
      expect(parseSkillsPreferencesUpdate(value)).toBeNull();
    }
  });

  it('preserves draft command metadata and tolerates invalid metadata', () => {
    expect(
      parseDraftCommandsResponse([
        { name: 'skill:grill', kind: 'skill' },
        { name: 'review', kind: 'command', commandType: 'prompt' },
        { name: 'model', kind: 'invalid', commandType: 'invalid' },
      ]),
    ).toEqual([
      { name: 'skill:grill', kind: 'skill' },
      { name: 'review', kind: 'command', commandType: 'prompt' },
      { name: 'model' },
    ]);
  });
});
