import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { interceptProcessExit } from '../src/main/process-exit';

interface ProcessExitSlot {
  exit: (code?: number | string | null) => unknown;
}

const exitSlot = process as unknown as ProcessExitSlot;
const originalExit = exitSlot.exit;

function callExit(code?: number | string | null): unknown {
  return exitSlot.exit(code);
}

function installFakeExit(recorded: (number | string | null | undefined)[]): void {
  exitSlot.exit = (code?: number | string | null): undefined => {
    recorded.push(code);
    return undefined;
  };
}

beforeEach(() => {
  process.exitCode = undefined;
});

afterEach(() => {
  exitSlot.exit = originalExit;
  process.exitCode = undefined;
});

describe('interceptProcessExit', () => {
  it('replaces process.exit and reports the numeric exit code', () => {
    const codes: number[] = [];
    const interception = interceptProcessExit((code) => {
      codes.push(code);
    });

    try {
      expect(exitSlot.exit).not.toBe(originalExit);
      expect(callExit(7)).toBeUndefined();
      expect(codes).toEqual([7]);
    } finally {
      interception.restore();
    }
  });

  it('restores the previous exit function before invoking the listener', () => {
    const fakeCalls: (number | string | null | undefined)[] = [];
    installFakeExit(fakeCalls);
    const codes: number[] = [];
    let exitDuringListener: ProcessExitSlot['exit'] | null = null;
    const interception = interceptProcessExit((code) => {
      codes.push(code);
      exitDuringListener = exitSlot.exit;
    });
    const interceptor = exitSlot.exit;

    try {
      callExit(0);
    } finally {
      interception.restore();
    }

    expect(codes).toEqual([0]);
    expect(exitDuringListener).not.toBeNull();
    expect(exitDuringListener).not.toBe(interceptor);
    callExit(4);
    expect(fakeCalls).toEqual([4]);
  });

  it('normalises numeric string exit codes', () => {
    const codes: number[] = [];
    const interception = interceptProcessExit((code) => {
      codes.push(code);
    });

    try {
      callExit('12');
      expect(codes).toEqual([12]);
    } finally {
      interception.restore();
    }
  });

  it('falls back to process.exitCode when no code is passed', () => {
    const codes: number[] = [];
    process.exitCode = 3;
    const interception = interceptProcessExit((code) => {
      codes.push(code);
    });

    try {
      callExit();
      expect(codes).toEqual([3]);
    } finally {
      interception.restore();
    }
  });

  it('falls back to zero for invalid or missing codes when exitCode is unset', () => {
    for (const code of ['not-a-number', null, undefined, Number.NaN]) {
      const codes: number[] = [];
      const interception = interceptProcessExit((value) => {
        codes.push(value);
      });
      try {
        callExit(code);
      } finally {
        interception.restore();
      }
      expect(codes, `exit code ${String(code)}`).toEqual([0]);
    }
  });

  it('restores the original exit function on restore and is idempotent', () => {
    const fakeCalls: (number | string | null | undefined)[] = [];
    installFakeExit(fakeCalls);
    const interception = interceptProcessExit(() => undefined);

    interception.restore();
    callExit(9);
    interception.restore();
    callExit(8);

    expect(fakeCalls).toEqual([9, 8]);
  });

  it('does not clobber an interceptor installed after it', () => {
    const firstCodes: number[] = [];
    const secondCodes: number[] = [];
    const outer = interceptProcessExit((code) => {
      firstCodes.push(code);
    });
    const inner = interceptProcessExit((code) => {
      secondCodes.push(code);
    });

    try {
      outer.restore();
      expect(exitSlot.exit).not.toBe(originalExit);

      callExit(5);
      expect(secondCodes).toEqual([5]);
      expect(firstCodes).toEqual([]);
    } finally {
      inner.restore();
    }
  });
});
