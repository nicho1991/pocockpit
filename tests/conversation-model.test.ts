import { describe, expect, it } from 'vitest';

import {
  CONVERSATION_COPY,
  formatClockTime,
  formatConversationMeter,
  formatPendingRetroSummary,
  formatResolvedQuestionnaireLine,
  type ConversationMeter,
  type ConversationSnapshot,
  type ConversationSnapshotEntry,
  type PendingRetro,
  type ResolvedQuestionnaireEntry,
} from '../src/shared/conversation';
import type { PendingQuestionnaire } from '../src/shared/questionnaire';
import { IDLE_HINT, QUEUE_HINT, EMPTY_SESSION_QUEUE } from '../src/shared/queue';
import type { SessionQueueState } from '../src/shared/queue';
import type { DraftCommand } from '../src/shared/draft-command';
import {
  acceptConversationSlashCommand,
  buildConversationViewModel,
  conversationSlashMenuFor,
  resolveConversationSendPrompt,
  translateConversationComposerKey,
} from '../src/renderer/conversation-model';
import type { ConversationViewModelInput } from '../src/renderer/conversation-model';

const HUMAN_ENTRY: ConversationSnapshotEntry = {
  id: 'm-human',
  kind: 'humanMessage',
  text: 'Tighten the welcome copy.',
  createdAt: '2026-01-04T14:01:00.000Z',
};

const AGENT_ENTRY: ConversationSnapshotEntry = {
  id: 'm-agent',
  kind: 'agentMessage',
  text: 'Done — the welcome now fits on one line.',
  createdAt: '2026-01-04T14:02:00.000Z',
};

const SILENT_ENTRY: ConversationSnapshotEntry = {
  id: 'm-silent',
  kind: 'silentTurn',
  text: CONVERSATION_COPY.silentTurn,
  createdAt: '2026-01-04T14:03:00.000Z',
};

const RESOLVED_ANSWERED: ResolvedQuestionnaireEntry = {
  id: 'q-answered',
  kind: 'resolvedQuestionnaire',
  status: 'Answered',
  questionCount: 2,
  resolvedAt: '2026-01-04T14:02:00.000Z',
};

const RESOLVED_DISMISSED: ResolvedQuestionnaireEntry = {
  id: 'q-dismissed',
  kind: 'resolvedQuestionnaire',
  status: 'Dismissed',
  questionCount: 3,
  resolvedAt: '2026-01-04T14:04:00.000Z',
};

const RESOLVED_STALE: ResolvedQuestionnaireEntry = {
  id: 'q-stale',
  kind: 'resolvedQuestionnaire',
  status: 'Stale',
  questionCount: 2,
  resolvedAt: '2026-01-04T14:05:00.000Z',
};

const PENDING_QUESTIONNAIRE: PendingQuestionnaire = {
  id: 'q-pending',
  context: 'I need two answers before I rename the tab and update the copy.',
  createdAt: '2026-01-04T14:07:00.000Z',
  questions: [
    { prompt: 'Should the tab read Conversation or Thread?' },
    { prompt: 'Should old sessions open on Conversation too?' },
  ],
};

const PENDING_RETRO: PendingRetro = {
  id: 'r-pending',
  questionCount: 3,
  createdAt: '2026-01-04T14:08:00.000Z',
};

function snapshot(overrides: Partial<ConversationSnapshot> = {}): ConversationSnapshot {
  return {
    sessionId: 's1',
    entries: [],
    pendingQuestionnaire: null,
    pendingRetro: null,
    meter: null,
    working: false,
    legacyTurns: [],
    legacy: false,
    ...overrides,
  };
}

function model(input: Partial<ConversationViewModelInput> & { snapshot?: ConversationSnapshot }) {
  return buildConversationViewModel({ snapshot: snapshot(), ...input });
}

describe('Conversation state matrix', () => {
  it('derives empty with the quiet empty state and a focused-ready composer', () => {
    const view = model({});
    expect(view.state).toBe('empty');
    expect(view.emptyTitle).toBe('No conversation yet');
    expect(view.emptyBody).toBe(
      'Messages you and the agent write will show up here. The agent\u2019s work still runs in Terminal.',
    );
    expect(view.items).toEqual([]);
    expect(view.legacy).toBeNull();
    expect(view.working).toBe(false);
    expect(view.workingLabel).toBe('Working…');
    expect(view.composer).toEqual({
      placeholder: 'Describe what should happen next…',
      hint: IDLE_HINT,
      mode: 'send',
      value: '',
      slashMenu: null,
    });
  });

  it('derives idle when entries exist and the composer sends', () => {
    const view = model({
      snapshot: snapshot({ entries: [HUMAN_ENTRY, AGENT_ENTRY] }),
    });
    expect(view.state).toBe('idle');
    expect(view.emptyTitle).toBeNull();
    expect(view.composer?.hint).toBe('Enter sends · Shift+Enter for a new line');
    expect(view.composer?.mode).toBe('send');
  });

  it('derives working from the snapshot or the live generating flag', () => {
    const fromSnapshot = model({ snapshot: snapshot({ working: true }) });
    expect(fromSnapshot.state).toBe('working');
    expect(fromSnapshot.working).toBe(true);
    expect(fromSnapshot.workingLabel).toBe('Working…');
    expect(fromSnapshot.composer?.hint).toBe('Enter queues · Alt+Enter steers');
    expect(fromSnapshot.composer?.mode).toBe('queue-steer');

    const fromLive = model({ snapshot: snapshot({ working: false }), generating: true });
    expect(fromLive.state).toBe('working');
    expect(fromLive.working).toBe(true);
    expect(fromLive.composer?.hint).toBe(QUEUE_HINT);
    expect(fromLive.composer?.mode).toBe('queue-steer');
  });

  it('prefers the pending Questionnaire over working, Retro and entries', () => {
    const view = model({
      snapshot: snapshot({
        entries: [HUMAN_ENTRY],
        pendingQuestionnaire: PENDING_QUESTIONNAIRE,
        pendingRetro: PENDING_RETRO,
        working: true,
      }),
    });
    expect(view.state).toBe('questionnaire');
    expect(view.pendingKind).toBe('questionnaire');
    expect(view.composer).toBeNull();
    expect(view.emptyTitle).toBeNull();
  });

  it('derives retro for a pending Retro and hides the composer', () => {
    const view = model({
      snapshot: snapshot({ entries: [HUMAN_ENTRY], pendingRetro: PENDING_RETRO }),
    });
    expect(view.state).toBe('retro');
    expect(view.pendingKind).toBe('retro');
    expect(view.composer).toBeNull();
  });

  it('treats a legacy-only Session as non-empty and keeps the composer', () => {
    const view = model({
      snapshot: snapshot({
        legacy: true,
        legacyTurns: [{ role: 'user', text: 'Earlier prompt' }],
      }),
    });
    expect(view.state).toBe('idle');
    expect(view.legacy).not.toBeNull();
    expect(view.composer).not.toBeNull();
  });
});

describe('Conversation thread items', () => {
  it('orders snapshot entries then the pending card at the end with You/Agent labels and HH:MM times', () => {
    const view = model({
      snapshot: snapshot({
        entries: [HUMAN_ENTRY, AGENT_ENTRY],
        pendingQuestionnaire: PENDING_QUESTIONNAIRE,
      }),
    });
    expect(view.items.map((item) => item.kind)).toEqual([
      'humanMessage',
      'agentMessage',
      'pendingQuestionnaire',
    ]);
    expect(view.items[0]).toMatchObject({
      label: 'You',
      text: 'Tighten the welcome copy.',
      timestamp: formatClockTime(HUMAN_ENTRY.createdAt),
    });
    expect(view.items[1]).toMatchObject({
      label: 'Agent',
      text: 'Done — the welcome now fits on one line.',
      timestamp: formatClockTime(AGENT_ENTRY.createdAt),
    });
    expect(view.items[0]?.timestamp).toMatch(/^\d{2}:\d{2}$/u);
  });

  it('builds the pending Questionnaire card with header, note, questions and action', () => {
    const view = model({
      snapshot: snapshot({ pendingQuestionnaire: PENDING_QUESTIONNAIRE }),
    });
    const card = view.items[0];
    expect(card?.kind).toBe('pendingQuestionnaire');
    expect(card?.header).toBe('Pending Questionnaire');
    expect(card?.meta).toBe('I need two answers before I rename the tab and update the copy.');
    expect(card?.text).toBe(card?.meta);
    expect(card?.questions).toEqual([
      'Should the tab read Conversation or Thread?',
      'Should old sessions open on Conversation too?',
    ]);
    expect(card?.action).toEqual({
      label: 'Answer in Feedback',
      target: 'questions',
      questionnaireId: 'q-pending',
    });
  });

  it('falls back to awaiting your answer when the pending Questionnaire has no context', () => {
    const view = model({
      snapshot: snapshot({
        pendingQuestionnaire: {
          id: 'q-plain',
          createdAt: '2026-01-04T14:07:00.000Z',
          questions: [{ prompt: 'One?' }, { prompt: 'Two?' }],
        },
      }),
    });
    const card = view.items[0];
    expect(card?.meta).toBe('2 questions · awaiting your answer');
    expect(card?.text).toBe('2 questions · awaiting your answer');
  });

  it('builds the pending Retro card with the settled summary and action', () => {
    const view = model({ snapshot: snapshot({ pendingRetro: PENDING_RETRO }) });
    const card = view.items[0];
    expect(card?.kind).toBe('pendingRetro');
    expect(card?.header).toBe('Pending Retro');
    expect(card?.text).toBe('3 reflection questions · ready when you are');
    expect(card?.text).toBe(formatPendingRetroSummary(PENDING_RETRO));
    expect(card?.action).toEqual({ label: 'Open Retro in Feedback', target: 'questions' });
  });

  it('renders resolved Questionnaire status lines for answered, dismissed and stale records', () => {
    const view = model({
      snapshot: snapshot({
        entries: [RESOLVED_ANSWERED, RESOLVED_DISMISSED, RESOLVED_STALE],
      }),
    });
    expect(view.items.map((item) => item.text)).toEqual([
      formatResolvedQuestionnaireLine(RESOLVED_ANSWERED),
      formatResolvedQuestionnaireLine(RESOLVED_DISMISSED),
      formatResolvedQuestionnaireLine(RESOLVED_STALE),
    ]);
    expect(view.items[0]?.text).toBe(
      `Questionnaire answered · 2 questions · ${formatClockTime(RESOLVED_ANSWERED.resolvedAt)}`,
    );
    expect(view.items[1]?.text).toContain('Questionnaire dismissed · 3 questions');
    expect(view.items[2]?.text).toContain('Questionnaire stale · 2 questions');
    for (const item of view.items) {
      expect(item.kind).toBe('resolvedQuestionnaire');
      expect(item.action).toEqual({
        label: 'View in Feedback →',
        target: 'questions',
        questionnaireId: item.id,
      });
    }
  });

  it('renders the exact neutral silent-turn system line', () => {
    const view = model({ snapshot: snapshot({ entries: [SILENT_ENTRY] }) });
    expect(view.items[0]).toMatchObject({
      kind: 'silentTurn',
      label: null,
      text: 'The agent ended its turn without a conversation message.',
    });
    expect(view.items[0]?.action).toBeUndefined();
    expect(view.items[0]?.text).toBe(CONVERSATION_COPY.silentTurn);
  });
});

describe('Conversation legacy block', () => {
  it('labels the read-only legacy transcript with human and agent turns and no actions', () => {
    const view = model({
      snapshot: snapshot({
        legacy: true,
        legacyTurns: [
          { role: 'user', text: 'Look at the Draft Session composer.' },
          { role: 'assistant', text: 'It has an empty state and a ready state.' },
        ],
      }),
    });
    expect(view.legacy).toEqual({
      label: 'Legacy transcript · Earlier turn · read-only',
      turns: [
        { role: 'user', label: 'You', text: 'Look at the Draft Session composer.' },
        { role: 'assistant', label: 'Agent', text: 'It has an empty state and a ready state.' },
      ],
    });
    expect(view.items).toEqual([]);
  });

  it('returns null legacy when there are no legacy turns', () => {
    expect(model({ snapshot: snapshot({ legacy: true }) }).legacy).toBeNull();
    expect(model({ snapshot: snapshot({ legacy: false }) }).legacy).toBeNull();
  });
});

describe('Conversation meter formatting', () => {
  const METER: ConversationMeter = {
    contextTokens: 38200,
    contextWindow: 200000,
    contextPercent: 19.1,
    sessionTokens: 1240000,
  };

  it('formats the settled context and Session token copy', () => {
    const view = model({ snapshot: snapshot({ meter: METER }) });
    expect(view.meter).toEqual({
      contextText: 'Context 38.2k / 200k · 19%',
      sessionText: 'Session 1.24M tokens',
      incomplete: false,
    });
    expect(view.meter).toEqual(formatConversationMeter(METER));
  });

  it('shows an incomplete context state after compaction while keeping Session tokens', () => {
    const view = model({
      snapshot: snapshot({
        meter: {
          contextTokens: null,
          contextWindow: 200000,
          contextPercent: null,
          sessionTokens: 5000,
        },
      }),
    });
    expect(view.meter).toEqual({
      contextText: 'Context unavailable',
      sessionText: 'Session 5k tokens',
      incomplete: true,
    });
  });

  it('returns null when the snapshot has no meter', () => {
    expect(model({ snapshot: snapshot({ meter: null }) }).meter).toBeNull();
  });
});

describe('Conversation queue and steering data', () => {
  it('summarises the queued tray with a pill label and removable items', () => {
    const queue: SessionQueueState = {
      steering: ['Steer now'],
      followUp: ['Also check the archive count', 'Then tighten the copy'],
    };
    const view = model({ snapshot: snapshot({ working: true }), queue });
    expect(view.queue).toEqual({
      count: 3,
      label: '3 queued',
      items: [
        { kind: 'steering', index: 0, text: 'Steer now' },
        { kind: 'followUp', index: 0, text: 'Also check the archive count' },
        { kind: 'followUp', index: 1, text: 'Then tighten the copy' },
      ],
    });
  });

  it('uses the singular pill label and reports an empty queue without a label', () => {
    expect(
      model({
        snapshot: snapshot({ working: true }),
        queue: { steering: [], followUp: ['One queued'] },
      }).queue,
    ).toEqual({
      count: 1,
      label: '1 queued',
      items: [{ kind: 'followUp', index: 0, text: 'One queued' }],
    });
    expect(model({ queue: EMPTY_SESSION_QUEUE }).queue).toEqual({
      count: 0,
      label: null,
      items: [],
    });
    expect(model({}).queue).toEqual({ count: 0, label: null, items: [] });
  });

  it('surfaces the transient Steering sent chip flag', () => {
    expect(model({ steeringSent: true }).steeringSent).toBe(true);
    expect(model({}).steeringSent).toBe(false);
  });

  it('marks queued human entries so Working… stays above them while working', () => {
    const queued: ConversationSnapshotEntry = {
      id: 'm-queued',
      kind: 'humanMessage',
      text: 'Also tighten the empty state.',
      createdAt: '2026-01-04T14:06:00.000Z',
    };
    const steered: ConversationSnapshotEntry = {
      id: 'm-steered',
      kind: 'humanMessage',
      text: 'Keep the copy short.',
      createdAt: '2026-01-04T14:06:30.000Z',
    };
    const view = model({
      snapshot: snapshot({ working: true, entries: [HUMAN_ENTRY, steered, queued] }),
      queue: { steering: [steered.text], followUp: [queued.text] },
    });
    expect(view.items.map((item) => item.queued === true)).toEqual([false, true, true]);
    expect(view.items.map((item) => item.id)).toEqual([HUMAN_ENTRY.id, steered.id, queued.id]);
    expect(view.state).toBe('working');
  });

  it('keeps the active prompt unmarked when a queued message repeats its text', () => {
    const view = model({
      snapshot: snapshot({
        working: true,
        entries: [HUMAN_ENTRY, { ...HUMAN_ENTRY, id: 'm-dup' }],
      }),
      queue: { steering: [], followUp: [HUMAN_ENTRY.text] },
    });
    expect(view.items.map((item) => item.queued === true)).toEqual([false, true]);
  });

  it('leaves entries unmarked when not working or when the queue is empty', () => {
    const idle = model({
      snapshot: snapshot({ working: false, entries: [HUMAN_ENTRY, AGENT_ENTRY] }),
      queue: { steering: [], followUp: [AGENT_ENTRY.text] },
    });
    expect(idle.items.every((item) => item.queued !== true)).toBe(true);
    const emptyQueue = model({
      snapshot: snapshot({ working: true, entries: [HUMAN_ENTRY] }),
      queue: EMPTY_SESSION_QUEUE,
    });
    expect(emptyQueue.items.every((item) => item.queued !== true)).toBe(true);
  });
});

describe('Conversation composer key translation', () => {
  const base = { key: 'Enter', generating: false };

  it('sends on Enter while idle and inserts a newline on Shift+Enter', () => {
    expect(translateConversationComposerKey(base)).toBe('send');
    expect(translateConversationComposerKey({ ...base, shiftKey: true })).toBe('newline');
  });

  it('queues on Enter and steers on Alt+Enter while generating', () => {
    expect(translateConversationComposerKey({ ...base, generating: true })).toBe('queue');
    expect(translateConversationComposerKey({ ...base, generating: true, altKey: true })).toBe(
      'steer',
    );
    expect(translateConversationComposerKey({ ...base, generating: true, shiftKey: true })).toBe(
      'newline',
    );
  });

  it('ignores Alt+Enter while idle, composing events, modifier chords and non-Enter keys', () => {
    expect(translateConversationComposerKey({ ...base, altKey: true })).toBe('none');
    expect(translateConversationComposerKey({ ...base, composing: true })).toBe('none');
    expect(translateConversationComposerKey({ ...base, ctrlKey: true })).toBe('none');
    expect(translateConversationComposerKey({ ...base, metaKey: true })).toBe('none');
    expect(translateConversationComposerKey({ ...base, key: 'a' })).toBe('none');
    expect(translateConversationComposerKey({ ...base, key: 'Escape' })).toBe('none');
  });

  it('accepts the slash completion and sends or queues when the menu has matches', () => {
    expect(
      translateConversationComposerKey({
        ...base,
        slashMenuOpen: true,
        slashMenuHasMatches: true,
      }),
    ).toBe('send');
    expect(
      translateConversationComposerKey({
        ...base,
        generating: true,
        slashMenuOpen: true,
        slashMenuHasMatches: true,
      }),
    ).toBe('queue');
    expect(
      translateConversationComposerKey({
        ...base,
        slashMenuOpen: true,
        slashMenuLoading: true,
        slashMenuHasMatches: false,
      }),
    ).toBe('send');
    expect(
      translateConversationComposerKey({
        ...base,
        slashMenuOpen: true,
        slashMenuHasMatches: false,
      }),
    ).toBe('none');
  });
});

describe('Conversation composer slash menu helpers', () => {
  const COMMANDS: readonly DraftCommand[] = [
    { name: 'clear', description: 'Clear the conversation' },
    { name: 'new', description: 'Start a new Session' },
    { name: 'handoff', description: 'Write a session handoff' },
  ];

  it('returns null unless the prompt starts with a slash command query', () => {
    expect(
      conversationSlashMenuFor({
        prompt: 'hello /clear',
        commands: COMMANDS,
        loading: false,
        dismissedFor: null,
        selectedIndex: 0,
      }),
    ).toBeNull();
  });

  it('filters commands, clamps selection and honours dismissal and loading', () => {
    const menu = conversationSlashMenuFor({
      prompt: '/cl',
      commands: COMMANDS,
      loading: false,
      dismissedFor: null,
      selectedIndex: 9,
    });
    expect(menu?.query).toBe('cl');
    expect(menu?.matches.map((command) => command.name)).toEqual(['clear']);
    expect(menu?.selectedIndex).toBe(0);
    expect(menu?.visible).toBe(true);

    expect(
      conversationSlashMenuFor({
        prompt: '/cl',
        commands: COMMANDS,
        loading: false,
        dismissedFor: '/cl',
        selectedIndex: 0,
      })?.visible,
    ).toBe(false);

    const loading = conversationSlashMenuFor({
      prompt: '/',
      commands: COMMANDS,
      loading: true,
      dismissedFor: null,
      selectedIndex: 0,
    });
    expect(loading).toMatchObject({ loading: true, matches: [], visible: true });
  });

  it('completes a command into the prompt and resolves it before sending', () => {
    expect(acceptConversationSlashCommand('/cl', { name: 'clear' })).toBe('/clear ');
    expect(
      resolveConversationSendPrompt({
        prompt: '/cl',
        commands: COMMANDS,
        loading: false,
        dismissed: false,
        selectedIndex: 0,
      }),
    ).toBe('/clear');
    expect(
      resolveConversationSendPrompt({
        prompt: 'plain text',
        commands: COMMANDS,
        loading: false,
        dismissed: false,
        selectedIndex: 0,
      }),
    ).toBe('plain text');
  });
});
