import { describe, expect, it } from 'vitest';

import {
  parseMainToWorkerMessage,
  parseWorkerToMainMessage,
} from '../src/shared/session-worker-protocol';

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
        initialPrompt: 'Fix it',
        cols: 80,
        rows: 24,
      }),
    ).toEqual({
      type: 'start',
      cwd: '/work/new',
      sessionId: 's-1',
      initialPrompt: 'Fix it',
      cols: 80,
      rows: 24,
    });
    expect(parseMainToWorkerMessage({ type: 'input', data: 'ls\r' })).toEqual({
      type: 'input',
      data: 'ls\r',
    });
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
      { type: 'start', cwd: '/work', initialPrompt: '', cols: 80, rows: 24 },
      { type: 'start', cwd: '/work', initialPrompt: 7, cols: 80, rows: 24 },
      { type: 'input', data: '' },
      { type: 'input', data: 7 },
      { type: 'resize', cols: 80, rows: -1 },
      { type: 'remove-queued', kind: 'other', index: 0, text: 'x' },
      { type: 'remove-queued', kind: 'followUp', index: -1, text: 'x' },
      { type: 'remove-queued', kind: 'followUp', index: 0, text: '' },
      { type: 'remove-queued', kind: 'followUp', index: 0, text: 7 },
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
        type: 'state',
        generating: true,
        queue: { steering: ['now'], followUp: ['later'] },
      }),
    ).toEqual({
      type: 'state',
      generating: true,
      queue: { steering: ['now'], followUp: ['later'] },
    });
    expect(parseWorkerToMainMessage({ type: 'name', name: 'Renamed' })).toEqual({
      type: 'name',
      name: 'Renamed',
    });
    expect(parseWorkerToMainMessage({ type: 'error', message: 'missing directory' })).toEqual({
      type: 'error',
      message: 'missing directory',
    });
    expect(parseWorkerToMainMessage({ type: 'exited', code: 1 })).toEqual({
      type: 'exited',
      code: 1,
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
      { type: 'state', generating: 'yes', queue: { steering: [], followUp: [] } },
      { type: 'state', generating: true, queue: { steering: 'nope', followUp: [] } },
      { type: 'name', name: 42 },
      { type: 'error', message: '' },
      { type: 'exited', code: 'zero' },
    ]) {
      expect(parseWorkerToMainMessage(value)).toBeNull();
    }
  });
});
