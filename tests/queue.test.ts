import { describe, expect, it } from 'vitest';

import {
  ALT_ENTER_SEQUENCE,
  ENTER_SEQUENCE,
  IDLE_HINT,
  QUEUE_HINT,
  SHIFT_ENTER_SEQUENCE,
  isQueueIndex,
  isQueueKind,
  messageHintFor,
  queueEntries,
  queuedMessageCount,
  removeQueuedMessageFromQueue,
  translateSessionInput,
} from '../src/shared/queue';

describe('message hints', () => {
  it('shows the queue and steer hint while generating', () => {
    expect(messageHintFor(true)).toBe(QUEUE_HINT);
    expect(QUEUE_HINT).toBe('Enter queues · Alt+Enter steers');
  });

  it('shows the idle send and newline hint while idle', () => {
    expect(messageHintFor(false)).toBe(IDLE_HINT);
    expect(IDLE_HINT).toBe('Enter sends · Shift+Enter for a new line');
  });
});

describe('translateSessionInput', () => {
  it('leaves idle Enter, Shift+Enter and Alt+Enter alone so pi submits and inserts newlines', () => {
    expect(translateSessionInput(ENTER_SEQUENCE, false)).toBe(ENTER_SEQUENCE);
    expect(translateSessionInput(SHIFT_ENTER_SEQUENCE, false)).toBe(SHIFT_ENTER_SEQUENCE);
    expect(translateSessionInput(ALT_ENTER_SEQUENCE, false)).toBe(ALT_ENTER_SEQUENCE);
    expect(translateSessionInput('hello', false)).toBe('hello');
  });

  it('swaps Enter to pi follow-up queue and Alt+Enter to immediate steer while generating', () => {
    expect(translateSessionInput(ENTER_SEQUENCE, true)).toBe(ALT_ENTER_SEQUENCE);
    expect(translateSessionInput(ALT_ENTER_SEQUENCE, true)).toBe(ENTER_SEQUENCE);
  });

  it('keeps Shift+Enter and pasted text untouched while generating', () => {
    expect(translateSessionInput(SHIFT_ENTER_SEQUENCE, true)).toBe(SHIFT_ENTER_SEQUENCE);
    expect(translateSessionInput('line one\rline two', true)).toBe('line one\rline two');
    expect(translateSessionInput('pasted line\r', true)).toBe('pasted line\r');
    expect(translateSessionInput('pasted line\x1b\r', true)).toBe('pasted line\x1b\r');
    expect(translateSessionInput('typed', true)).toBe('typed');
  });

  it('swaps a trailing submit sequence on a whole Conversation message chunk while generating', () => {
    expect(translateSessionInput('hello\r', true, true)).toBe('hello\x1b\r');
    expect(translateSessionInput('hello\x1b\r', true, true)).toBe('hello\r');
    expect(translateSessionInput('hello\r', false, true)).toBe('hello\r');
    expect(translateSessionInput('hello\x1b\r', false, true)).toBe('hello\x1b\r');
    expect(translateSessionInput('hello\r', true)).toBe('hello\r');
  });
});

describe('queue projection', () => {
  it('counts steering and follow-up messages together', () => {
    expect(queuedMessageCount(undefined)).toBe(0);
    expect(queuedMessageCount({ steering: [], followUp: [] })).toBe(0);
    expect(queuedMessageCount({ steering: ['now'], followUp: ['a', 'b'] })).toBe(3);
  });

  it('lists steering messages before follow-up messages in FIFO order with original indices', () => {
    expect(queueEntries({ steering: ['now'], followUp: ['first', 'second'] })).toEqual([
      { kind: 'steering', index: 0, text: 'now' },
      { kind: 'followUp', index: 0, text: 'first' },
      { kind: 'followUp', index: 1, text: 'second' },
    ]);
  });

  it('returns an empty list for an absent or empty queue', () => {
    expect(queueEntries(undefined)).toEqual([]);
    expect(queueEntries({ steering: [], followUp: [] })).toEqual([]);
  });
});

describe('removeQueuedMessageFromQueue', () => {
  const queue = { steering: ['now'], followUp: ['first', 'middle', 'last'] };

  it('removes only a middle follow-up and preserves the order of the rest', () => {
    expect(
      removeQueuedMessageFromQueue(queue, { kind: 'followUp', index: 1, text: 'middle' }),
    ).toEqual({ steering: ['now'], followUp: ['first', 'last'] });
    expect(queue).toEqual({ steering: ['now'], followUp: ['first', 'middle', 'last'] });
  });

  it('removes a steering message without disturbing follow-ups', () => {
    expect(
      removeQueuedMessageFromQueue(queue, { kind: 'steering', index: 0, text: 'now' }),
    ).toEqual({ steering: [], followUp: ['first', 'middle', 'last'] });
  });

  it('rejects out-of-range, mismatched or malformed removals', () => {
    expect(
      removeQueuedMessageFromQueue(queue, { kind: 'followUp', index: 3, text: 'missing' }),
    ).toBeNull();
    expect(
      removeQueuedMessageFromQueue(queue, { kind: 'followUp', index: -1, text: 'first' }),
    ).toBeNull();
    expect(
      removeQueuedMessageFromQueue(queue, { kind: 'followUp', index: 1, text: 'first' }),
    ).toBeNull();
    expect(
      removeQueuedMessageFromQueue(queue, { kind: 'steering', index: 0, text: 'wrong' }),
    ).toBeNull();
  });
});

describe('queue payload guards', () => {
  it('accepts only known queue kinds and non-negative integer indices', () => {
    expect(isQueueKind('steering')).toBe(true);
    expect(isQueueKind('followUp')).toBe(true);
    expect(isQueueKind('other')).toBe(false);
    expect(isQueueKind(null)).toBe(false);
    expect(isQueueIndex(0)).toBe(true);
    expect(isQueueIndex(2)).toBe(true);
    expect(isQueueIndex(-1)).toBe(false);
    expect(isQueueIndex(1.5)).toBe(false);
    expect(isQueueIndex('0')).toBe(false);
  });
});
