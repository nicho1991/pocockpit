import { describe, expect, it } from 'vitest';

import {
  parseMainToWorkerMessage,
  parseWorkerToMainMessage,
} from '../src/shared/session-worker-protocol';
import type { WorkerSandboxSnapshot } from '../src/shared/sandbox-agent';
import {
  RETRO_ADDITION_DESCRIPTION_MAX_LENGTH,
  RETRO_FIX_MAX_LENGTH,
  RETRO_REMARKS_MAX_LENGTH,
} from '../src/shared/retro';

const PENDING_QUESTIONNAIRE = {
  id: 'q-1',
  context: 'We need to lock down the schema.',
  questions: [
    { prompt: 'Which database should we use?', recommendation: 'PostgreSQL' },
    { prompt: 'Which deployment target?' },
  ],
  createdAt: '2026-12-30T10:00:00.000Z',
};

const PENDING_RETRO = {
  id: 'r-1',
  context: 'Wrap-up findings',
  items: [
    {
      title: 'Tighten the seam',
      finding: 'Two modules own the same state.',
      recommendation: 'Move ownership into the store.',
    },
    { title: 'Drop dead copy', finding: 'An obsolete label is still exported.' },
  ],
  createdAt: '2026-12-30T10:00:00.000Z',
};

const SANDBOX_SNAPSHOT: WorkerSandboxSnapshot = {
  attachedName: 'alpha-abc123',
  state: 'live',
  startError: null,
  outboxHostDir: '/home/tester/.cache/kde-sandbox/alpha-abc123/out',
  harnessPath: '/repo/tools/kde-sandbox/kde-harness',
  harnessReason: null,
  environment: { XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/tester' },
};

describe('parseMainToWorkerMessage', () => {
  it('accepts start, input, resize and stop messages', () => {
    expect(
      parseMainToWorkerMessage({
        type: 'start',
        cwd: '/work/alpha',
        resumeFile: '/pi/a1.jsonl',
        cols: 100,
        rows: 30,
      }),
    ).toEqual({
      type: 'start',
      cwd: '/work/alpha',
      resumeFile: '/pi/a1.jsonl',
      cols: 100,
      rows: 30,
    });
    expect(
      parseMainToWorkerMessage({ type: 'start', cwd: '/work/alpha', cols: 80, rows: 24 }),
    ).toEqual({
      type: 'start',
      cwd: '/work/alpha',
      cols: 80,
      rows: 24,
    });
    expect(
      parseMainToWorkerMessage({
        type: 'start',
        cwd: '/work/new',
        sessionId: 's-1',
        cols: 80,
        rows: 24,
      }),
    ).toEqual({
      type: 'start',
      cwd: '/work/new',
      sessionId: 's-1',
      cols: 80,
      rows: 24,
    });
    expect(
      parseMainToWorkerMessage({
        type: 'start',
        cwd: '/work/new',
        sessionId: 's-2',
        cols: 80,
        rows: 24,
        skillPreferences: { order: 'commands', disabledSkills: ['b', 'a', 'b', ' a '] },
      }),
    ).toEqual({
      type: 'start',
      cwd: '/work/new',
      sessionId: 's-2',
      cols: 80,
      rows: 24,
      skillPreferences: { order: 'commands', disabledSkills: ['b', 'a'] },
    });
    expect(
      parseMainToWorkerMessage({
        type: 'skills-presentation',
        order: 'commands',
        disabledSkills: ['hidden'],
      }),
    ).toEqual({
      type: 'skills-presentation',
      order: 'commands',
      disabledSkills: ['hidden'],
    });
    expect(parseMainToWorkerMessage({ type: 'skills-presentation' })).toEqual({
      type: 'skills-presentation',
      order: 'skills',
      disabledSkills: [],
    });
    expect(parseMainToWorkerMessage({ type: 'submit', text: 'Fix it' })).toEqual({
      type: 'submit',
      text: 'Fix it',
    });
    expect(parseMainToWorkerMessage({ type: 'input', data: 'ls\r' })).toEqual({
      type: 'input',
      data: 'ls\r',
    });
    expect(
      parseMainToWorkerMessage({ type: 'input', data: 'hello\r', origin: 'conversation' }),
    ).toEqual({
      type: 'input',
      data: 'hello\r',
      origin: 'conversation',
    });
    expect(
      parseMainToWorkerMessage({ type: 'input', data: 'hello\r', origin: 'other' }),
    ).toBeNull();
    expect(parseMainToWorkerMessage({ type: 'resize', cols: 120, rows: 40 })).toEqual({
      type: 'resize',
      cols: 120,
      rows: 40,
    });
    expect(parseMainToWorkerMessage({ type: 'stop' })).toEqual({ type: 'stop' });
    expect(
      parseMainToWorkerMessage({
        type: 'remove-queued',
        kind: 'followUp',
        index: 1,
        text: 'middle',
      }),
    ).toEqual({ type: 'remove-queued', kind: 'followUp', index: 1, text: 'middle' });
    expect(
      parseMainToWorkerMessage({ type: 'rename', requestId: 3, name: 'Release notes' }),
    ).toEqual({
      type: 'rename',
      requestId: 3,
      name: 'Release notes',
    });
    expect(
      parseMainToWorkerMessage({ type: 'sandbox-snapshot', snapshot: SANDBOX_SNAPSHOT }),
    ).toEqual({ type: 'sandbox-snapshot', snapshot: SANDBOX_SNAPSHOT });
    expect(
      parseMainToWorkerMessage({
        type: 'project-context',
        project: { id: 'p_acme', name: 'Acme', archived: false },
      }),
    ).toEqual({
      type: 'project-context',
      project: { id: 'p_acme', name: 'Acme', archived: false, directory: null, branch: null },
    });
    expect(parseMainToWorkerMessage({ type: 'project-context', project: null })).toEqual({
      type: 'project-context',
      project: null,
    });
    expect(
      parseMainToWorkerMessage({
        type: 'projects-state-response',
        requestId: 4,
        payload: '{"projects":[],"sessions":[]}',
      }),
    ).toEqual({
      type: 'projects-state-response',
      requestId: 4,
      payload: '{"projects":[],"sessions":[]}',
    });
    expect(
      parseMainToWorkerMessage({
        type: 'questionnaire-resolve',
        id: 'q-1',
        outcome: 'Answered',
        answers: ['PostgreSQL', ''],
        remarks: 'Ship it',
      }),
    ).toEqual({
      type: 'questionnaire-resolve',
      id: 'q-1',
      outcome: 'Answered',
      answers: ['PostgreSQL', ''],
      remarks: 'Ship it',
    });
    expect(
      parseMainToWorkerMessage({
        type: 'questionnaire-resolve',
        id: 'q-2',
        outcome: 'Answered',
        answers: ['PostgreSQL'],
      }),
    ).toEqual({
      type: 'questionnaire-resolve',
      id: 'q-2',
      outcome: 'Answered',
      answers: ['PostgreSQL'],
    });
    expect(
      parseMainToWorkerMessage({
        type: 'questionnaire-resolve',
        id: 'q-3',
        outcome: 'Dismissed',
      }),
    ).toEqual({ type: 'questionnaire-resolve', id: 'q-3', outcome: 'Dismissed' });
    expect(
      parseMainToWorkerMessage({ type: 'retro-resolve', id: 'r-1', outcome: 'Dismissed' }),
    ).toEqual({ type: 'retro-resolve', id: 'r-1', outcome: 'Dismissed' });
    expect(
      parseMainToWorkerMessage({
        type: 'retro-resolve',
        id: 'r-3',
        outcome: 'Submitted',
        fixes: ['Ship the seam', ''],
        remarks: 'About to ship',
      }),
    ).toEqual({
      type: 'retro-resolve',
      id: 'r-3',
      outcome: 'Submitted',
      fixes: ['Ship the seam', ''],
      remarks: 'About to ship',
    });
    expect(
      parseMainToWorkerMessage({
        type: 'retro-resolve',
        id: 'r-2',
        outcome: 'Redone',
        fixes: ['Ship the seam', ''],
        remarks: 'Please redo',
        additions: [{ id: 'addition-1', description: 'Check the rail', note: 'Near the top' }],
      }),
    ).toEqual({
      type: 'retro-resolve',
      id: 'r-2',
      outcome: 'Redone',
      fixes: ['Ship the seam', ''],
      remarks: 'Please redo',
      additions: [{ id: 'addition-1', description: 'Check the rail', note: 'Near the top' }],
    });
    expect(
      parseMainToWorkerMessage({
        type: 'project-notes-response',
        requestId: 5,
        payload: '{"status":"ungrouped"}',
      }),
    ).toEqual({
      type: 'project-notes-response',
      requestId: 5,
      payload: '{"status":"ungrouped"}',
    });
    expect(
      parseMainToWorkerMessage({
        type: 'project-tldr-response',
        requestId: 6,
        payload: '{"status":"ungrouped"}',
      }),
    ).toEqual({
      type: 'project-tldr-response',
      requestId: 6,
      payload: '{"status":"ungrouped"}',
    });
    expect(
      parseMainToWorkerMessage({
        type: 'set-project-tldr-response',
        requestId: 7,
        payload: '{"status":"saved"}',
      }),
    ).toEqual({
      type: 'set-project-tldr-response',
      requestId: 7,
      payload: '{"status":"saved"}',
    });
  });

  it('rejects malformed messages', () => {
    for (const value of [
      null,
      undefined,
      'start',
      [],
      {},
      { type: 'unknown' },
      { type: 'start', cwd: '', cols: 80, rows: 24 },
      { type: 'start', cwd: '/work', cols: 0, rows: 24 },
      { type: 'start', cwd: '/work', resumeFile: 42, cols: 80, rows: 24 },
      { type: 'start', cwd: '/work', sessionId: '', cols: 80, rows: 24 },
      { type: 'start', cwd: '/work', sessionId: 7, cols: 80, rows: 24 },
      { type: 'start', cwd: '/work', cols: 80, rows: 24, skillPreferences: null },
      { type: 'start', cwd: '/work', cols: 80, rows: 24, skillPreferences: 'nope' },
      {
        type: 'start',
        cwd: '/work',
        cols: 80,
        rows: 24,
        skillPreferences: { order: 'sideways' },
      },
      {
        type: 'start',
        cwd: '/work',
        cols: 80,
        rows: 24,
        skillPreferences: { order: 'skills', disabledSkills: 'nope' },
      },
      {
        type: 'start',
        cwd: '/work',
        cols: 80,
        rows: 24,
        skillPreferences: { order: 'skills', disabledSkills: [''] },
      },
      {
        type: 'start',
        cwd: '/work',
        cols: 80,
        rows: 24,
        skillPreferences: { order: 'skills', disabledSkills: [7] },
      },
      { type: 'skills-presentation', order: 'sideways' },
      { type: 'skills-presentation', disabledSkills: 'nope' },
      { type: 'skills-presentation', disabledSkills: [''] },
      {
        type: 'start',
        cwd: '/work',
        sessionId: 's-1',
        initialPrompt: 'stale sender',
        cols: 80,
        rows: 24,
      },
      {
        type: 'start',
        cwd: '/work',
        initialPrompt: '',
        cols: 80,
        rows: 24,
      },
      { type: 'input', data: '' },
      { type: 'input', data: 7 },
      { type: 'submit', text: '' },
      { type: 'submit', text: 7 },
      { type: 'resize', cols: 80, rows: -1 },
      { type: 'remove-queued', kind: 'other', index: 0, text: 'x' },
      { type: 'remove-queued', kind: 'followUp', index: -1, text: 'x' },
      { type: 'remove-queued', kind: 'followUp', index: 0, text: '' },
      { type: 'remove-queued', kind: 'followUp', index: 0, text: 7 },
      { type: 'rename', name: 'Release notes' },
      { type: 'rename', requestId: 0, name: 'Release notes' },
      { type: 'rename', requestId: -1, name: 'Release notes' },
      { type: 'rename', requestId: 1.5, name: 'Release notes' },
      { type: 'rename', requestId: '3', name: 'Release notes' },
      { type: 'rename', requestId: 3 },
      { type: 'rename', requestId: 3, name: '' },
      { type: 'rename', requestId: 3, name: 7 },
      { type: 'sandbox-snapshot' },
      { type: 'sandbox-snapshot', snapshot: null },
      { type: 'sandbox-snapshot', snapshot: { ...SANDBOX_SNAPSHOT, attachedName: 'Bad Name' } },
      { type: 'sandbox-snapshot', snapshot: { ...SANDBOX_SNAPSHOT, state: 'unknown' } },
      {
        type: 'sandbox-snapshot',
        snapshot: { ...SANDBOX_SNAPSHOT, outboxHostDir: 'relative/out' },
      },
      { type: 'sandbox-snapshot', snapshot: { ...SANDBOX_SNAPSHOT, environment: null } },
      { type: 'sandbox-snapshot', snapshot: { ...SANDBOX_SNAPSHOT, startError: '' } },
      { type: 'project-context' },
      { type: 'project-context', project: 'p_acme' },
      { type: 'project-context', project: { id: '', name: 'Acme' } },
      { type: 'project-context', project: { id: 'p_acme', name: '' } },
      { type: 'project-context', project: { id: 'p_acme', name: 7 } },
      { type: 'projects-state-response', payload: '{}' },
      { type: 'projects-state-response', requestId: 0, payload: '{}' },
      { type: 'projects-state-response', requestId: -1, payload: '{}' },
      { type: 'projects-state-response', requestId: 1.5, payload: '{}' },
      { type: 'projects-state-response', requestId: '1', payload: '{}' },
      { type: 'projects-state-response', requestId: 1 },
      { type: 'projects-state-response', requestId: 1, payload: '' },
      { type: 'projects-state-response', requestId: 1, payload: null },
      { type: 'projects-state-response', requestId: 1, payload: 7 },
      { type: 'questionnaire-resolve', outcome: 'Answered', answers: [] },
      { type: 'questionnaire-resolve', id: '', outcome: 'Answered', answers: [] },
      { type: 'questionnaire-resolve', id: 7, outcome: 'Answered', answers: [] },
      { type: 'questionnaire-resolve', id: 'q-1' },
      { type: 'questionnaire-resolve', id: 'q-1', outcome: 'Pending' },
      { type: 'questionnaire-resolve', id: 'q-1', outcome: 'Stale' },
      { type: 'questionnaire-resolve', id: 'q-1', outcome: 'answered', answers: [] },
      { type: 'questionnaire-resolve', id: 'q-1', outcome: 'Answered' },
      { type: 'questionnaire-resolve', id: 'q-1', outcome: 'Answered', answers: 'yes' },
      { type: 'questionnaire-resolve', id: 'q-1', outcome: 'Answered', answers: null },
      { type: 'questionnaire-resolve', id: 'q-1', outcome: 'Answered', answers: [7] },
      { type: 'questionnaire-resolve', id: 'q-1', outcome: 'Answered', answers: ['ok', null] },
      {
        type: 'questionnaire-resolve',
        id: 'q-1',
        outcome: 'Answered',
        answers: Array.from({ length: 21 }, () => ''),
      },
      {
        type: 'questionnaire-resolve',
        id: 'q-1',
        outcome: 'Answered',
        answers: ['ok'],
        remarks: 7,
      },
      {
        type: 'questionnaire-resolve',
        id: 'q-1',
        outcome: 'Dismissed',
        answers: [],
      },
      { type: 'questionnaire-resolve', id: 'q-1', outcome: 'Dismissed', remarks: 'no' },
      { type: 'retro-resolve' },
      { type: 'retro-resolve', id: '', outcome: 'Dismissed' },
      { type: 'retro-resolve', id: 7, outcome: 'Dismissed' },
      { type: 'retro-resolve', id: 'r-1', outcome: 'Pending' },
      { type: 'retro-resolve', id: 'r-1', outcome: 'Submitted' },
      {
        type: 'retro-resolve',
        id: 'r-1',
        outcome: 'Submitted',
        fixes: [],
        remarks: '',
        additions: [],
      },
      {
        type: 'retro-resolve',
        id: 'r-1',
        outcome: 'Submitted',
        fixes: [],
        remarks: '',
        additions: [{ id: 'addition-1', description: 'Check the rail' }],
      },
      { type: 'retro-resolve', id: 'r-1', outcome: 'Dismissed', fixes: ['x'] },
      { type: 'retro-resolve', id: 'r-1', outcome: 'Dismissed', remarks: 'no' },
      { type: 'retro-resolve', id: 'r-1', outcome: 'Redone' },
      {
        type: 'retro-resolve',
        id: 'r-1',
        outcome: 'Redone',
        fixes: 'nope',
        remarks: '',
        additions: [],
      },
      {
        type: 'retro-resolve',
        id: 'r-1',
        outcome: 'Redone',
        fixes: [7],
        remarks: '',
        additions: [],
      },
      { type: 'retro-resolve', id: 'r-1', outcome: 'Redone', fixes: [], remarks: 7, additions: [] },
      {
        type: 'retro-resolve',
        id: 'r-1',
        outcome: 'Redone',
        fixes: [],
        remarks: '',
        additions: 'no',
      },
      {
        type: 'retro-resolve',
        id: 'r-1',
        outcome: 'Redone',
        fixes: [],
        remarks: '',
        additions: [{ id: 'addition-1' }],
      },
      {
        type: 'retro-resolve',
        id: 'r-1',
        outcome: 'Submitted',
        fixes: ['x'.repeat(RETRO_FIX_MAX_LENGTH + 1)],
        remarks: '',
      },
      {
        type: 'retro-resolve',
        id: 'r-1',
        outcome: 'Submitted',
        fixes: ['Ship the seam'],
        remarks: 'x'.repeat(RETRO_REMARKS_MAX_LENGTH + 1),
      },
      {
        type: 'retro-resolve',
        id: 'r-1',
        outcome: 'Redone',
        fixes: [],
        remarks: '',
        additions: [
          { id: 'addition-1', description: 'x'.repeat(RETRO_ADDITION_DESCRIPTION_MAX_LENGTH + 1) },
        ],
      },
      { type: 'project-notes-response', payload: '{}' },
      { type: 'project-notes-response', requestId: 0, payload: '{}' },
      { type: 'project-notes-response', requestId: -1, payload: '{}' },
      { type: 'project-notes-response', requestId: 1.5, payload: '{}' },
      { type: 'project-notes-response', requestId: '1', payload: '{}' },
      { type: 'project-notes-response', requestId: 1 },
      { type: 'project-notes-response', requestId: 1, payload: '' },
      { type: 'project-notes-response', requestId: 1, payload: null },
      { type: 'project-notes-response', requestId: 1, payload: 7 },
      { type: 'project-tldr-response', payload: '{}' },
      { type: 'project-tldr-response', requestId: 0, payload: '{}' },
      { type: 'project-tldr-response', requestId: -1, payload: '{}' },
      { type: 'project-tldr-response', requestId: 1.5, payload: '{}' },
      { type: 'project-tldr-response', requestId: '1', payload: '{}' },
      { type: 'project-tldr-response', requestId: 1 },
      { type: 'project-tldr-response', requestId: 1, payload: '' },
      { type: 'project-tldr-response', requestId: 1, payload: null },
      { type: 'project-tldr-response', requestId: 1, payload: 7 },
      { type: 'set-project-tldr-response', payload: '{}' },
      { type: 'set-project-tldr-response', requestId: 0, payload: '{}' },
      { type: 'set-project-tldr-response', requestId: -1, payload: '{}' },
      { type: 'set-project-tldr-response', requestId: 1.5, payload: '{}' },
      { type: 'set-project-tldr-response', requestId: '1', payload: '{}' },
      { type: 'set-project-tldr-response', requestId: 1 },
      { type: 'set-project-tldr-response', requestId: 1, payload: '' },
      { type: 'set-project-tldr-response', requestId: 1, payload: null },
      { type: 'set-project-tldr-response', requestId: 1, payload: 7 },
    ]) {
      expect(parseMainToWorkerMessage(value)).toBeNull();
    }
  });
});

describe('parseWorkerToMainMessage', () => {
  it('accepts worker lifecycle and terminal messages', () => {
    expect(parseWorkerToMainMessage({ type: 'output', data: 'hello' })).toEqual({
      type: 'output',
      data: 'hello',
    });
    expect(
      parseWorkerToMainMessage({
        type: 'ready',
        sessionId: 'a1',
        sessionFile: '/pi/a1.jsonl',
      }),
    ).toEqual({ type: 'ready', sessionId: 'a1', sessionFile: '/pi/a1.jsonl' });
    expect(
      parseWorkerToMainMessage({
        type: 'ready',
        sessionId: 'a1',
        sessionFile: '/pi/a1.jsonl',
        agentTempDir: '/tmp/pocockpit-agent-abc123',
      }),
    ).toEqual({
      type: 'ready',
      sessionId: 'a1',
      sessionFile: '/pi/a1.jsonl',
      agentTempDir: '/tmp/pocockpit-agent-abc123',
    });
    expect(
      parseWorkerToMainMessage({
        type: 'agent-temp',
        agentTempDir: '/tmp/pocockpit-agent-abc123',
      }),
    ).toEqual({ type: 'agent-temp', agentTempDir: '/tmp/pocockpit-agent-abc123' });
    expect(
      parseWorkerToMainMessage({
        type: 'state',
        generating: true,
        queue: { steering: ['now'], followUp: ['later'] },
      }),
    ).toEqual({
      type: 'state',
      generating: true,
      queue: { steering: ['now'], followUp: ['later'] },
    });
    expect(
      parseWorkerToMainMessage({
        type: 'commands',
        commands: [
          { name: 'model', description: 'Choose model', argumentHint: '<model>' },
          { name: 'skill:grill-with-docs' },
        ],
      }),
    ).toEqual({
      type: 'commands',
      commands: [
        { name: 'model', description: 'Choose model', argumentHint: '<model>' },
        { name: 'skill:grill-with-docs' },
      ],
    });
    expect(parseWorkerToMainMessage({ type: 'commands', commands: [] })).toEqual({
      type: 'commands',
      commands: [],
    });
    expect(
      parseWorkerToMainMessage({ type: 'transcript-appended', sessionFile: '/pi/a1.jsonl' }),
    ).toEqual({ type: 'transcript-appended', sessionFile: '/pi/a1.jsonl' });
    expect(parseWorkerToMainMessage({ type: 'transcript-appended' })).toEqual({
      type: 'transcript-appended',
    });
    expect(parseWorkerToMainMessage({ type: 'error', message: 'missing directory' })).toEqual({
      type: 'error',
      message: 'missing directory',
    });
    expect(parseWorkerToMainMessage({ type: 'exited', code: 1 })).toEqual({
      type: 'exited',
      code: 1,
    });
    expect(
      parseWorkerToMainMessage({
        type: 'artifact',
        artifact: {
          kind: 'link',
          title: 'Checkout flow prototype',
          ref: 'http://localhost:5173/checkout',
          description: 'Local prototype',
        },
      }),
    ).toEqual({
      type: 'artifact',
      artifact: {
        kind: 'link',
        title: 'Checkout flow prototype',
        ref: 'http://localhost:5173/checkout',
        description: 'Local prototype',
      },
    });
    expect(
      parseWorkerToMainMessage({
        type: 'artifact',
        artifact: { kind: 'image', title: 'Hero screenshot', ref: '/work/alpha/hero.png' },
      }),
    ).toEqual({
      type: 'artifact',
      artifact: { kind: 'image', title: 'Hero screenshot', ref: '/work/alpha/hero.png' },
    });
    expect(parseWorkerToMainMessage({ type: 'rename-result', requestId: 4, ok: true })).toEqual({
      type: 'rename-result',
      requestId: 4,
      ok: true,
    });
    expect(
      parseWorkerToMainMessage({
        type: 'rename-result',
        requestId: 5,
        ok: false,
        error: 'Pi session is unavailable',
      }),
    ).toEqual({
      type: 'rename-result',
      requestId: 5,
      ok: false,
      error: 'Pi session is unavailable',
    });
    expect(parseWorkerToMainMessage({ type: 'projects-state-request', requestId: 9 })).toEqual({
      type: 'projects-state-request',
      requestId: 9,
    });
    expect(
      parseWorkerToMainMessage({
        type: 'projects-state-request',
        requestId: 10,
        projectId: 'p_1',
      }),
    ).toEqual({
      type: 'projects-state-request',
      requestId: 10,
      projectId: 'p_1',
    });
    expect(
      parseWorkerToMainMessage({
        type: 'questionnaire-pending',
        pending: PENDING_QUESTIONNAIRE,
      }),
    ).toEqual({ type: 'questionnaire-pending', pending: PENDING_QUESTIONNAIRE });
    expect(parseWorkerToMainMessage({ type: 'questionnaire-stale', id: 'q-1' })).toEqual({
      type: 'questionnaire-stale',
      id: 'q-1',
    });
    const agentMessage = {
      id: 'm-1',
      kind: 'agentMessage' as const,
      text: 'Working on it.',
      createdAt: '2026-12-30T10:00:00.000Z',
    };
    expect(
      parseWorkerToMainMessage({ type: 'conversation-message', record: agentMessage }),
    ).toEqual({ type: 'conversation-message', record: agentMessage });
    const silentTurn = {
      id: 'm-2',
      kind: 'silentTurn' as const,
      text: 'The agent ended its turn without a conversation message.',
      createdAt: '2026-12-30T10:01:00.000Z',
    };
    expect(parseWorkerToMainMessage({ type: 'conversation-message', record: silentTurn })).toEqual({
      type: 'conversation-message',
      record: silentTurn,
    });
    const meter = {
      contextTokens: 38200,
      contextWindow: 200000,
      contextPercent: 19.1,
      sessionTokens: 1234,
    };
    expect(parseWorkerToMainMessage({ type: 'conversation-stats', meter })).toEqual({
      type: 'conversation-stats',
      meter,
    });
    const nullMeter = {
      contextTokens: null,
      contextWindow: 200000,
      contextPercent: null,
      sessionTokens: 1234,
    };
    expect(parseWorkerToMainMessage({ type: 'conversation-stats', meter: nullMeter })).toEqual({
      type: 'conversation-stats',
      meter: nullMeter,
    });
    expect(parseWorkerToMainMessage({ type: 'retro-pending', pending: PENDING_RETRO })).toEqual({
      type: 'retro-pending',
      pending: PENDING_RETRO,
    });
    expect(parseWorkerToMainMessage({ type: 'retro-stale', id: 'r-1' })).toEqual({
      type: 'retro-stale',
      id: 'r-1',
    });
    expect(parseWorkerToMainMessage({ type: 'project-notes-request', requestId: 11 })).toEqual({
      type: 'project-notes-request',
      requestId: 11,
    });
    expect(parseWorkerToMainMessage({ type: 'project-tldr-request', requestId: 12 })).toEqual({
      type: 'project-tldr-request',
      requestId: 12,
    });
    expect(
      parseWorkerToMainMessage({
        type: 'set-project-tldr-request',
        requestId: 13,
        paragraph: 'Ledger sync ships payout reconciliation for payouts.',
      }),
    ).toEqual({
      type: 'set-project-tldr-request',
      requestId: 13,
      paragraph: 'Ledger sync ships payout reconciliation for payouts.',
    });
  });

  it('rejects malformed worker messages', () => {
    for (const value of [
      null,
      undefined,
      'output',
      [],
      {},
      { type: 'output', data: 7 },
      { type: 'ready', sessionId: '' },
      { type: 'ready', agentTempDir: '' },
      { type: 'agent-temp' },
      { type: 'agent-temp', agentTempDir: '' },
      { type: 'agent-temp', agentTempDir: 7 },
      { type: 'agent-temp', agentTempDir: null },
      { type: 'commands', commands: 'model' },
      { type: 'commands', commands: [{ name: '' }] },
      { type: 'commands', commands: [{ name: 'model', description: 7 }] },
      { type: 'commands', commands: null },
      { type: 'transcript-appended', sessionFile: '' },
      { type: 'transcript-appended', sessionFile: 7 },
      { type: 'state', generating: 'yes', queue: { steering: [], followUp: [] } },
      { type: 'state', generating: true, queue: { steering: 'nope', followUp: [] } },
      { type: 'error', message: '' },
      { type: 'exited', code: 'zero' },
      { type: 'artifact' },
      { type: 'artifact', artifact: null },
      { type: 'artifact', artifact: { kind: 'video', title: 'Clip', ref: '/work/clip.mp4' } },
      { type: 'artifact', artifact: { kind: 'file', title: 'Report', ref: 'reports/report.csv' } },
      { type: 'artifact', artifact: { kind: 'link', title: 'Preview', ref: '/work/preview.html' } },
      { type: 'artifact', artifact: { kind: 'file', title: '', ref: '/work/report.csv' } },
      { type: 'rename-result', ok: true },
      { type: 'rename-result', requestId: 0, ok: true },
      { type: 'rename-result', requestId: -2, ok: true },
      { type: 'rename-result', requestId: 1.5, ok: true },
      { type: 'rename-result', requestId: '1', ok: true },
      { type: 'rename-result', requestId: 1, ok: 'yes' },
      { type: 'rename-result', requestId: 1 },
      { type: 'rename-result', requestId: 1, ok: false },
      { type: 'rename-result', requestId: 1, ok: false, error: '' },
      { type: 'rename-result', requestId: 1, ok: false, error: 7 },
      { type: 'rename-result', requestId: 1, ok: true, error: 'stale failure' },
      { type: 'projects-state-request' },
      { type: 'projects-state-request', requestId: 0 },
      { type: 'projects-state-request', requestId: -3 },
      { type: 'projects-state-request', requestId: 1.5 },
      { type: 'projects-state-request', requestId: '9' },
      { type: 'projects-state-request', requestId: 9, projectId: '' },
      { type: 'projects-state-request', requestId: 9, projectId: 7 },
      { type: 'projects-state-request', requestId: 9, projectId: null },
      { type: 'questionnaire-pending' },
      { type: 'questionnaire-pending', pending: null },
      { type: 'questionnaire-pending', pending: {} },
      { type: 'questionnaire-pending', pending: { ...PENDING_QUESTIONNAIRE, id: '' } },
      {
        type: 'questionnaire-pending',
        pending: { ...PENDING_QUESTIONNAIRE, context: '   ' },
      },
      {
        type: 'questionnaire-pending',
        pending: { ...PENDING_QUESTIONNAIRE, questions: [{ prompt: 'Only one?' }] },
      },
      {
        type: 'questionnaire-pending',
        pending: {
          ...PENDING_QUESTIONNAIRE,
          questions: [{ prompt: 'First?' }, { prompt: 'Second?', recommendation: '   ' }],
        },
      },
      { type: 'questionnaire-stale' },
      { type: 'questionnaire-stale', id: '' },
      { type: 'questionnaire-stale', id: 7 },
      { type: 'conversation-message' },
      { type: 'conversation-message', record: null },
      { type: 'conversation-message', record: {} },
      {
        type: 'conversation-message',
        record: {
          id: 'm-1',
          kind: 'humanMessage',
          text: 'Spoofed',
          createdAt: '2026-12-30T10:00:00.000Z',
        },
      },
      {
        type: 'conversation-message',
        record: {
          id: '',
          kind: 'agentMessage',
          text: 'Missing id',
          createdAt: '2026-12-30T10:00:00.000Z',
        },
      },
      {
        type: 'conversation-message',
        record: {
          id: 'm-1',
          kind: 'agentMessage',
          text: '   ',
          createdAt: '2026-12-30T10:00:00.000Z',
        },
      },
      { type: 'conversation-message', record: { id: 'm-1', kind: 'resolvedQuestionnaire' } },
      { type: 'conversation-stats' },
      { type: 'conversation-stats', meter: null },
      { type: 'conversation-stats', meter: {} },
      {
        type: 'conversation-stats',
        meter: { contextTokens: -1, contextWindow: 200000, contextPercent: 19, sessionTokens: 1 },
      },
      {
        type: 'conversation-stats',
        meter: { contextTokens: 1, contextWindow: '200k', contextPercent: 19, sessionTokens: 1 },
      },
      {
        type: 'conversation-stats',
        meter: {
          contextTokens: null,
          contextWindow: null,
          contextPercent: null,
          sessionTokens: -5,
        },
      },
      { type: 'retro-pending' },
      { type: 'retro-pending', pending: null },
      { type: 'retro-pending', pending: {} },
      { type: 'retro-pending', pending: { ...PENDING_RETRO, id: '' } },
      { type: 'retro-pending', pending: { ...PENDING_RETRO, items: [] } },
      { type: 'retro-pending', pending: { ...PENDING_RETRO, items: [{ title: 'x' }] } },
      { type: 'retro-pending', pending: { ...PENDING_RETRO, context: '   ' } },
      {
        type: 'retro-pending',
        pending: {
          ...PENDING_RETRO,
          items: [
            {
              title: 'Tighten the seam',
              finding: 'Evidence.',
              acceptedFix: 'x'.repeat(RETRO_FIX_MAX_LENGTH + 1),
            },
          ],
        },
      },
      { type: 'retro-stale' },
      { type: 'retro-stale', id: '' },
      { type: 'retro-stale', id: 7 },
      { type: 'project-notes-request' },
      { type: 'project-notes-request', requestId: 0 },
      { type: 'project-notes-request', requestId: -1 },
      { type: 'project-notes-request', requestId: 1.5 },
      { type: 'project-notes-request', requestId: '11' },
      { type: 'project-tldr-request' },
      { type: 'project-tldr-request', requestId: 0 },
      { type: 'project-tldr-request', requestId: -1 },
      { type: 'project-tldr-request', requestId: 1.5 },
      { type: 'project-tldr-request', requestId: '12' },
      { type: 'set-project-tldr-request' },
      { type: 'set-project-tldr-request', requestId: 13 },
      { type: 'set-project-tldr-request', requestId: 0, paragraph: 'Ships payouts.' },
      { type: 'set-project-tldr-request', requestId: -1, paragraph: 'Ships payouts.' },
      { type: 'set-project-tldr-request', requestId: 1.5, paragraph: 'Ships payouts.' },
      { type: 'set-project-tldr-request', requestId: '13', paragraph: 'Ships payouts.' },
      { type: 'set-project-tldr-request', requestId: 13, paragraph: '' },
      { type: 'set-project-tldr-request', requestId: 13, paragraph: 7 },
      { type: 'set-project-tldr-request', requestId: 13, paragraph: null },
    ]) {
      expect(parseWorkerToMainMessage(value)).toBeNull();
    }
  });
});
