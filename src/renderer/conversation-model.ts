import {
  CONVERSATION_COPY,
  formatClockTime,
  formatConversationMeter,
  formatPendingRetroSummary,
  questionCountLabel,
  formatResolvedQuestionnaireLine,
} from '../shared/conversation';
import type {
  AgentMessageEntry,
  ConversationMeter,
  ConversationMeterText,
  ConversationSnapshot,
  ConversationSnapshotEntry,
  HumanMessageEntry,
  PendingRetro,
} from '../shared/conversation';
import type { PendingQuestionnaire } from '../shared/questionnaire';
import {
  completeDraftCommand,
  detectSlashCommandQuery,
  filterDraftCommands,
  resolveDraftSendPrompt,
} from '../shared/draft-command';
import type { DraftCommand } from '../shared/draft-command';
import { queuedMessageCount, queueEntries } from '../shared/queue';
import type { QueuedMessageTarget, SessionQueueState } from '../shared/queue';
import { formattedBlocksForEntry } from '../shared/formatted-conversation';
import type { FormattedBlock } from '../shared/formatted-conversation';

export type ConversationStateKind = 'empty' | 'idle' | 'working' | 'questionnaire' | 'retro';

export type ConversationComposerMode = 'send' | 'queue-steer';
export type ConversationSendAction = 'send' | 'queue' | 'steer';

export interface ConversationCardAction {
  readonly label: string;
  readonly target: 'questions';
  readonly questionnaireId?: string;
}

export type ConversationViewItemKind =
  | 'humanMessage'
  | 'agentMessage'
  | 'silentTurn'
  | 'resolvedQuestionnaire'
  | 'pendingQuestionnaire'
  | 'pendingRetro';

export interface ConversationViewItem {
  readonly id: string;
  readonly kind: ConversationViewItemKind;
  readonly label: string | null;
  readonly ariaLabel: string | null;
  readonly header: string | null;
  readonly text: string;
  readonly timestamp: string | null;
  readonly blocks: readonly FormattedBlock[] | null;
  readonly queued?: boolean;
  readonly meta?: string;
  readonly questions?: readonly string[];
  readonly action?: ConversationCardAction;
}

export interface ConversationLegacyTurnView {
  readonly role: 'user' | 'assistant';
  readonly label: string;
  readonly text: string;
}

export interface ConversationLegacyModel {
  readonly label: string;
  readonly turns: readonly ConversationLegacyTurnView[];
}

export interface ConversationSlashMenuModel {
  readonly query: string;
  readonly matches: readonly DraftCommand[];
  readonly loading: boolean;
  readonly visible: boolean;
  readonly selectedIndex: number;
}

export interface ConversationComposerModel {
  readonly placeholder: string;
  readonly hint: string;
  readonly mode: ConversationComposerMode;
  readonly value: string;
  readonly slashMenu: ConversationSlashMenuModel | null;
  readonly disabled?: boolean;
}

export interface ConversationQueueModel {
  readonly count: number;
  readonly label: string | null;
  readonly items: readonly QueuedMessageTarget[];
}

export interface ConversationViewModel {
  readonly sessionId: string;
  readonly state: ConversationStateKind;
  readonly items: readonly ConversationViewItem[];
  readonly legacy: ConversationLegacyModel | null;
  readonly meter: ConversationMeterText | null;
  readonly composer: ConversationComposerModel | null;
  readonly working: boolean;
  readonly workingLabel: string;
  readonly emptyTitle: string | null;
  readonly emptyBody: string | null;
  readonly steeringSent: boolean;
  readonly queue: ConversationQueueModel;
  readonly pendingKind: 'questionnaire' | 'retro' | null;
}

export interface ConversationViewModelInput {
  readonly snapshot: ConversationSnapshot;
  readonly generating?: boolean | undefined;
  readonly queue?: SessionQueueState | undefined;
  readonly steeringSent?: boolean | undefined;
  readonly booting?: boolean | undefined;
  readonly composerDraft?: string | undefined;
  readonly slashMenu?: ConversationSlashMenuModel | null | undefined;
}

function pendingQuestionnaireItem(pending: PendingQuestionnaire): ConversationViewItem {
  const count = pending.questions.length;
  const context = pending.context?.trim() ?? '';
  const note = context.length > 0 ? context : `${questionCountLabel(count)} · awaiting your answer`;
  return {
    id: pending.id,
    kind: 'pendingQuestionnaire',
    label: null,
    ariaLabel: null,
    header: CONVERSATION_COPY.pendingQuestionnaireHeader,
    text: note,
    timestamp: formatClockTime(pending.createdAt),
    blocks: null,
    meta: note,
    questions: pending.questions.map((question) => question.prompt),
    action: {
      label: CONVERSATION_COPY.answerInFeedback,
      target: 'questions',
      questionnaireId: pending.id,
    },
  };
}

function pendingRetroItem(pending: PendingRetro): ConversationViewItem {
  const summary = formatPendingRetroSummary(pending);
  return {
    id: pending.id,
    kind: 'pendingRetro',
    label: null,
    ariaLabel: null,
    header: CONVERSATION_COPY.pendingRetroHeader,
    text: summary,
    timestamp: formatClockTime(pending.createdAt),
    blocks: null,
    meta: summary,
    action: { label: CONVERSATION_COPY.openRetroInFeedback, target: 'questions' },
  };
}

function messageItem(entry: HumanMessageEntry | AgentMessageEntry): ConversationViewItem {
  const label =
    entry.kind === 'humanMessage' ? CONVERSATION_COPY.humanLabel : CONVERSATION_COPY.agentLabel;
  const timestamp = formatClockTime(entry.createdAt);
  return {
    id: entry.id,
    kind: entry.kind,
    label,
    ariaLabel: `${label} at ${timestamp}`,
    header: null,
    text: entry.text,
    timestamp,
    blocks: formattedBlocksForEntry(entry),
  };
}

function entryItem(entry: ConversationSnapshotEntry): ConversationViewItem {
  if (entry.kind === 'humanMessage' || entry.kind === 'agentMessage') {
    return messageItem(entry);
  }
  if (entry.kind === 'resolvedQuestionnaire') {
    return {
      id: entry.id,
      kind: 'resolvedQuestionnaire',
      label: null,
      ariaLabel: null,
      header: null,
      text: formatResolvedQuestionnaireLine(entry),
      timestamp: formatClockTime(entry.resolvedAt),
      blocks: null,
      action: {
        label: CONVERSATION_COPY.viewInFeedback,
        target: 'questions',
        questionnaireId: entry.id,
      },
    };
  }
  return {
    id: entry.id,
    kind: 'silentTurn',
    label: null,
    ariaLabel: null,
    header: null,
    text: entry.text.trim().length > 0 ? entry.text : CONVERSATION_COPY.silentTurn,
    timestamp: formatClockTime(entry.createdAt),
    blocks: null,
  };
}

function deriveState(snapshot: ConversationSnapshot, working: boolean): ConversationStateKind {
  if (snapshot.pendingQuestionnaire !== null) {
    return 'questionnaire';
  }
  if (snapshot.pendingRetro !== null) {
    return 'retro';
  }
  if (working) {
    return 'working';
  }
  if (snapshot.entries.length === 0 && snapshot.legacyTurns.length === 0 && !snapshot.legacy) {
    return 'empty';
  }
  return 'idle';
}

function buildLegacy(snapshot: ConversationSnapshot): ConversationLegacyModel | null {
  if (snapshot.legacyTurns.length === 0) {
    return null;
  }
  return {
    label: CONVERSATION_COPY.legacyLabel,
    turns: snapshot.legacyTurns.map((turn) => ({
      role: turn.role,
      label: turn.role === 'user' ? CONVERSATION_COPY.humanLabel : CONVERSATION_COPY.agentLabel,
      text: turn.text,
    })),
  };
}

function buildQueueModel(queue: SessionQueueState | undefined): ConversationQueueModel {
  const count = queuedMessageCount(queue);
  return {
    count,
    label: count === 0 ? null : count === 1 ? '1 queued' : `${String(count)} queued`,
    items: queueEntries(queue),
  };
}

// Human entries for messages still sitting in the live queue: they are appended as soon as
// they are sent, so while working they must render below the Working… indicator rather than
// pushing it down with every newly queued message.
function markQueuedItems(
  items: readonly ConversationViewItem[],
  queue: SessionQueueState | undefined,
  working: boolean,
): ConversationViewItem[] {
  if (!working) {
    return [...items];
  }
  const queued = new Map<string, number>();
  for (const entry of queueEntries(queue)) {
    const key = entry.text.trim();
    if (key.length === 0) {
      continue;
    }
    queued.set(key, (queued.get(key) ?? 0) + 1);
  }
  if (queued.size === 0) {
    return [...items];
  }
  const marked = [...items];
  for (let index = marked.length - 1; index >= 0 && queued.size > 0; index -= 1) {
    const item = marked[index];
    if (item?.kind !== 'humanMessage') {
      continue;
    }
    const key = item.text.trim();
    const remaining = queued.get(key) ?? 0;
    if (remaining === 0) {
      continue;
    }
    if (remaining === 1) {
      queued.delete(key);
    } else {
      queued.set(key, remaining - 1);
    }
    marked[index] = { ...item, queued: true };
  }
  return marked;
}

function buildMeter(meter: ConversationMeter | null): ConversationMeterText | null {
  return meter === null ? null : formatConversationMeter(meter);
}

export interface ConversationBootingSession {
  readonly booting?: boolean;
  readonly running?: boolean;
  readonly error?: string;
}

export function conversationComposerBooting(
  session: ConversationBootingSession | undefined,
): boolean {
  if (session === undefined) {
    return false;
  }
  if (session.error !== undefined && session.error.length > 0) {
    return false;
  }
  // A focused Session without a runtime yet is still booting even before the worker exists.
  return session.booting === true || session.running !== true;
}

export function buildConversationViewModel(
  input: ConversationViewModelInput,
): ConversationViewModel {
  const { snapshot } = input;
  const working = snapshot.working || input.generating === true;
  const state = deriveState(snapshot, working);
  const rawItems: ConversationViewItem[] = snapshot.entries.map(entryItem);
  if (snapshot.pendingQuestionnaire !== null) {
    rawItems.push(pendingQuestionnaireItem(snapshot.pendingQuestionnaire));
  } else if (snapshot.pendingRetro !== null) {
    rawItems.push(pendingRetroItem(snapshot.pendingRetro));
  }
  const items = markQueuedItems(rawItems, input.queue, working);
  const pendingKind =
    snapshot.pendingQuestionnaire !== null
      ? 'questionnaire'
      : snapshot.pendingRetro !== null
        ? 'retro'
        : null;
  const readyComposer: ConversationComposerModel = {
    placeholder: CONVERSATION_COPY.composerPlaceholder,
    hint: working ? CONVERSATION_COPY.queueHint : CONVERSATION_COPY.idleHint,
    mode: working ? 'queue-steer' : 'send',
    value: input.composerDraft ?? '',
    slashMenu: input.slashMenu ?? null,
  };
  const composer: ConversationComposerModel | null =
    pendingKind !== null
      ? null
      : input.booting === true
        ? {
            ...readyComposer,
            placeholder: CONVERSATION_COPY.bootingPlaceholder,
            hint: '',
            mode: 'send',
            slashMenu: null,
            disabled: true,
          }
        : readyComposer;
  return {
    sessionId: snapshot.sessionId,
    state,
    items,
    legacy: buildLegacy(snapshot),
    meter: buildMeter(snapshot.meter),
    composer,
    working,
    workingLabel: CONVERSATION_COPY.working,
    emptyTitle: state === 'empty' ? CONVERSATION_COPY.empty : null,
    emptyBody: state === 'empty' ? CONVERSATION_COPY.emptyBody : null,
    steeringSent: input.steeringSent === true,
    queue: buildQueueModel(input.queue),
    pendingKind,
  };
}

export type ConversationComposerKeyAction = 'send' | 'queue' | 'steer' | 'newline' | 'none';

export interface ConversationComposerKeyInput {
  readonly key: string;
  readonly shiftKey?: boolean;
  readonly altKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly composing?: boolean;
  readonly generating: boolean;
  readonly slashMenuOpen?: boolean;
  readonly slashMenuLoading?: boolean;
  readonly slashMenuHasMatches?: boolean;
}

export function translateConversationComposerKey(
  input: ConversationComposerKeyInput,
): ConversationComposerKeyAction {
  if (
    input.composing === true ||
    input.ctrlKey === true ||
    input.metaKey === true ||
    input.key !== 'Enter'
  ) {
    return 'none';
  }
  if (input.shiftKey === true) {
    return 'newline';
  }
  if (input.altKey === true) {
    return input.generating ? 'steer' : 'none';
  }
  if (
    input.slashMenuOpen === true &&
    input.slashMenuLoading !== true &&
    input.slashMenuHasMatches !== true
  ) {
    // An open menu with nothing to accept keeps typing: Enter inserts a newline.
    return 'none';
  }
  return input.generating ? 'queue' : 'send';
}

export interface ConversationSlashMenuInput {
  readonly prompt: string;
  readonly commands: readonly DraftCommand[];
  readonly loading: boolean;
  readonly dismissedFor: string | null;
  readonly selectedIndex: number;
}

export function conversationSlashMenuFor(
  input: ConversationSlashMenuInput,
): ConversationSlashMenuModel | null {
  const query = detectSlashCommandQuery(input.prompt);
  if (query === null) {
    return null;
  }
  const matches = input.loading ? [] : filterDraftCommands(input.commands, query.query);
  const selectedIndex =
    matches.length === 0 ? 0 : Math.min(Math.max(input.selectedIndex, 0), matches.length - 1);
  return {
    query: query.query,
    matches,
    loading: input.loading,
    visible: input.dismissedFor !== input.prompt,
    selectedIndex,
  };
}

export function acceptConversationSlashCommand(prompt: string, command: DraftCommand): string {
  return completeDraftCommand(prompt, command);
}

export interface ConversationSendPromptInput {
  readonly prompt: string;
  readonly commands: readonly DraftCommand[];
  readonly loading: boolean;
  readonly dismissed: boolean;
  readonly selectedIndex: number;
}

export function resolveConversationSendPrompt(input: ConversationSendPromptInput): string {
  const resolution = resolveDraftSendPrompt(input);
  return resolution.prompt;
}
