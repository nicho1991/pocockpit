export type QueueKind = 'steering' | 'followUp';

export interface SessionQueueState {
  readonly steering: readonly string[];
  readonly followUp: readonly string[];
}

export const EMPTY_SESSION_QUEUE: SessionQueueState = { steering: [], followUp: [] };

// pi-tui uses legacy key encoding because xterm.js has no kitty keyboard protocol.
export const ENTER_SEQUENCE = '\r';
export const ALT_ENTER_SEQUENCE = '\x1b\r';
export const SHIFT_ENTER_SEQUENCE = '\x1b[27;2;13~';

export const QUEUE_HINT = 'Enter queues · Alt+Enter steers';
export const IDLE_HINT = 'Enter sends · Shift+Enter for a new line';

export interface QueuedMessageEntry {
  readonly kind: QueueKind;
  readonly index: number;
  readonly text: string;
}

export interface QueuedMessageTarget {
  readonly kind: QueueKind;
  readonly index: number;
  readonly text: string;
}

export function isQueueKind(value: unknown): value is QueueKind {
  return value === 'steering' || value === 'followUp';
}

export function isQueueIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

export function queuedMessageCount(queue: SessionQueueState | undefined): number {
  if (queue === undefined) {
    return 0;
  }
  return queue.steering.length + queue.followUp.length;
}

export function queueEntries(queue: SessionQueueState | undefined): QueuedMessageEntry[] {
  if (queue === undefined) {
    return [];
  }
  const entries: QueuedMessageEntry[] = [];
  queue.steering.forEach((text, index) => {
    entries.push({ kind: 'steering', index, text });
  });
  queue.followUp.forEach((text, index) => {
    entries.push({ kind: 'followUp', index, text });
  });
  return entries;
}

export function removeQueuedMessageFromQueue(
  queue: SessionQueueState,
  target: QueuedMessageTarget,
): SessionQueueState | null {
  if (!isQueueKind(target.kind) || !isQueueIndex(target.index)) {
    return null;
  }
  const messages = target.kind === 'steering' ? queue.steering : queue.followUp;
  if (target.index >= messages.length || messages[target.index] !== target.text) {
    return null;
  }
  const remaining = messages.filter((_text, index) => index !== target.index);
  return target.kind === 'steering'
    ? { steering: remaining, followUp: [...queue.followUp] }
    : { steering: [...queue.steering], followUp: remaining };
}

export function translateSessionInput(data: string, generating: boolean): string {
  if (!generating) {
    return data;
  }
  if (data === ENTER_SEQUENCE) {
    return ALT_ENTER_SEQUENCE;
  }
  if (data === ALT_ENTER_SEQUENCE) {
    return ENTER_SEQUENCE;
  }
  return data;
}

export function messageHintFor(generating: boolean): string {
  return generating ? QUEUE_HINT : IDLE_HINT;
}
