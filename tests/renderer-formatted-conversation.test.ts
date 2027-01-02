import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { functionBody } from './helpers/source';

import {
  CONVERSATION_MESSAGE_FORMAT,
  CONVERSATION_COPY,
  formatClockTime,
} from '../src/shared/conversation';
import type {
  AgentMessageEntry,
  ConversationSnapshot,
  ConversationSnapshotEntry,
  HumanMessageEntry,
  ResolvedQuestionnaireEntry,
} from '../src/shared/conversation';
import { buildConversationViewModel } from '../src/renderer/conversation-model';

const root = path.resolve(__dirname, '..');
const conversationSource = readFileSync(path.join(root, 'src/renderer/conversation.ts'), 'utf8');
const modelSource = readFileSync(path.join(root, 'src/renderer/conversation-model.ts'), 'utf8');
const styleSource = readFileSync(path.join(root, 'src/renderer/style.css'), 'utf8');

const FORMATTED_TEXT =
  'Updated **two** files.\n\n- {success}Checks passed{/success}\n- run `npm run check`';

const CREATED_AT = '2026-01-04T14:02:00.000Z';

const HUMAN_ENTRY: HumanMessageEntry = {
  id: 'm-human',
  kind: 'humanMessage',
  text: 'Tighten the welcome copy.',
  createdAt: '2026-01-04T14:01:00.000Z',
};

const FORMATTED_AGENT: AgentMessageEntry = {
  id: 'm-agent-formatted',
  kind: 'agentMessage',
  text: FORMATTED_TEXT,
  createdAt: CREATED_AT,
  format: CONVERSATION_MESSAGE_FORMAT,
};

const PLAIN_AGENT: AgentMessageEntry = {
  id: 'm-agent-plain',
  kind: 'agentMessage',
  text: FORMATTED_TEXT,
  createdAt: '2026-01-04T14:03:00.000Z',
};

const SILENT_ENTRY: ConversationSnapshotEntry = {
  id: 'm-silent',
  kind: 'silentTurn',
  text: CONVERSATION_COPY.silentTurn,
  createdAt: '2026-01-04T14:04:00.000Z',
};

const RESOLVED_ENTRY: ResolvedQuestionnaireEntry = {
  id: 'q-answered',
  kind: 'resolvedQuestionnaire',
  status: 'Answered',
  questionCount: 2,
  resolvedAt: '2026-01-04T14:05:00.000Z',
};

function snapshot(entries: readonly ConversationSnapshotEntry[]): ConversationSnapshot {
  return {
    sessionId: 's1',
    entries,
    pendingQuestionnaire: null,
    pendingRetro: null,
    meter: null,
    working: false,
    legacyTurns: [],
    legacy: false,
  };
}

describe('Formatted Conversation Message view model', () => {
  it('parses marked agent messages into blocks with semantic roles and leaves every other entry plain', () => {
    const view = buildConversationViewModel({
      snapshot: snapshot([HUMAN_ENTRY, FORMATTED_AGENT, PLAIN_AGENT, SILENT_ENTRY, RESOLVED_ENTRY]),
    });
    const [human, formatted, plainAgent, silent, resolved] = view.items;

    expect(formatted?.kind).toBe('agentMessage');
    expect(formatted?.text).toBe(FORMATTED_TEXT);
    expect(formatted?.blocks).toEqual([
      {
        kind: 'paragraph',
        spans: [
          { kind: 'text', text: 'Updated ' },
          { kind: 'bold', text: 'two' },
          { kind: 'text', text: ' files.' },
        ],
      },
      {
        kind: 'bulletList',
        items: [
          [{ kind: 'role', role: 'success', text: 'Checks passed' }],
          [
            { kind: 'text', text: 'run ' },
            { kind: 'code', text: 'npm run check' },
          ],
        ],
      },
    ]);

    expect(human?.blocks).toBeNull();
    expect(plainAgent?.blocks).toBeNull();
    expect(silent?.blocks).toBeNull();
    expect(resolved?.blocks).toBeNull();
  });

  it('keeps malformed markers and disallowed constructs literal through the view model', () => {
    const text =
      'Keep {info}note{/info} and <b>raw</b>.\n\n# Heading\n\n[link](https://example.test)';
    const entry: AgentMessageEntry = {
      id: 'm-agent-literal',
      kind: 'agentMessage',
      text,
      createdAt: CREATED_AT,
      format: CONVERSATION_MESSAGE_FORMAT,
    };
    const view = buildConversationViewModel({ snapshot: snapshot([entry]) });
    expect(view.items[0]?.text).toBe(text);
    expect(view.items[0]?.blocks).toEqual([
      {
        kind: 'paragraph',
        spans: [{ kind: 'text', text: 'Keep {info}note{/info} and <b>raw</b>.' }],
      },
      { kind: 'paragraph', spans: [{ kind: 'text', text: '# Heading' }] },
      {
        kind: 'paragraph',
        spans: [{ kind: 'text', text: '[link](https://example.test)' }],
      },
    ]);
  });

  it('leaves pending Questionnaire and Retro cards plain', () => {
    const view = buildConversationViewModel({
      snapshot: {
        ...snapshot([]),
        pendingRetro: {
          id: 'r-pending',
          questionCount: 3,
          createdAt: '2026-01-04T14:08:00.000Z',
        },
      },
    });
    expect(view.items[0]?.kind).toBe('pendingRetro');
    expect(view.items[0]?.blocks).toBeNull();
    expect(view.items[0]?.ariaLabel).toBeNull();
  });

  it('gives message entries Agent at HH:MM / You at HH:MM accessible labels', () => {
    const view = buildConversationViewModel({
      snapshot: snapshot([HUMAN_ENTRY, FORMATTED_AGENT, PLAIN_AGENT, SILENT_ENTRY, RESOLVED_ENTRY]),
    });
    const [human, formatted, plainAgent, silent, resolved] = view.items;

    expect(human?.ariaLabel).toBe(`You at ${formatClockTime(HUMAN_ENTRY.createdAt)}`);
    expect(formatted?.ariaLabel).toBe(`Agent at ${formatClockTime(CREATED_AT)}`);
    expect(plainAgent?.ariaLabel).toBe(`Agent at ${formatClockTime(PLAIN_AGENT.createdAt)}`);
    expect(formatted?.ariaLabel).toMatch(/^Agent at \d{2}:\d{2}$/u);
    expect(human?.ariaLabel).toMatch(/^You at \d{2}:\d{2}$/u);
    expect(silent?.ariaLabel).toBeNull();
    expect(resolved?.ariaLabel).toBeNull();
  });
});

describe('Formatted Conversation Message DOM rendering', () => {
  it('renders formatted blocks inside the agent bubble and keeps plain entries on the plain text path', () => {
    const build = functionBody(conversationSource, 'buildMessage');
    expect(build).toContain('item.blocks');
    expect(build).toContain('conversation-text');
    expect(build).toContain('ariaLabel');
    expect(build).toContain('conversation-who-dot');
    expect(conversationSource).toContain("createElement('strong'");
    expect(conversationSource).toContain("createElement('em'");
    expect(conversationSource).toContain("createElement('code'");
    expect(conversationSource).toContain("createElement('ul'");
    expect(conversationSource).toContain("createElement('ol'");
    expect(conversationSource).toContain("createElement('li'");
    expect(conversationSource).toContain("createElement('br'");
  });

  it('builds formatted nodes with safe DOM APIs only and no unsafe sinks or disallowed elements', () => {
    for (const source of [conversationSource, modelSource]) {
      for (const sink of [
        'innerHTML',
        'outerHTML',
        'innerText',
        'insertAdjacentHTML',
        'document.write',
        'eval(',
      ]) {
        expect(source).not.toContain(sink);
      }
    }
    const formatted = ['buildFormattedBlocks', 'buildFormattedInline']
      .map((name) => functionBody(conversationSource, name))
      .join('\n');
    for (const tag of [
      "'a'",
      "'img'",
      "'h1'",
      "'h2'",
      "'h3'",
      "'table'",
      "'pre'",
      "'iframe'",
      "'script'",
      "'style'",
    ]) {
      expect(formatted).not.toContain(`createElement(${tag}`);
    }
    expect(formatted).toContain('createElement(');
    expect(formatted).not.toContain('innerHTML');
    expect(formatted).toContain('conversation-md-role');
    expect(formatted).toContain('dataset');
  });

  it('styles formatted blocks, semantic roles and inline code with existing theme tokens', () => {
    for (const selector of [
      '.conversation-md-paragraph',
      '.conversation-md-list',
      '.conversation-md-bold',
      '.conversation-md-italic',
      '.conversation-md-code',
      '.conversation-md-role',
      '.conversation-role-accent',
      '.conversation-role-success',
      '.conversation-role-warning',
      '.conversation-role-danger',
      '.conversation-role-muted',
    ]) {
      expect(styleSource).toContain(selector);
    }
    const rule = (selector: string): string =>
      new RegExp(`\\.${selector}\\s*\\{([^}]*)\\}`, 'u').exec(styleSource)?.[1] ?? '';
    expect(rule('conversation-role-accent')).toContain('var(--accent)');
    expect(rule('conversation-role-success')).toContain('var(--green)');
    expect(rule('conversation-role-warning')).toContain('var(--amber)');
    expect(rule('conversation-role-danger')).toContain('var(--red)');
    expect(rule('conversation-role-muted')).toContain('var(--text-muted)');
    expect(rule('conversation-md-code')).toContain('var(--mono)');
    const bubble = rule('conversation-bubble');
    expect(bubble).toContain('border: 1px solid var(--border)');
    expect(bubble).toContain('border-radius: 8px');
    expect(bubble).toContain('background: var(--surface-2)');
    expect(rule('conversation-bubble.human')).toContain('var(--human-bg)');
    const conversationCss = styleSource.slice(styleSource.indexOf('/* Conversation Tab */'));
    expect(conversationCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/u);
    expect(conversationCss).not.toMatch(/\brgba?\(/u);
  });
});
