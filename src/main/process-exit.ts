export interface ProcessExitInterception {
  restore(): void;
}

function normalizeExitCode(code: number | string | null | undefined): number {
  if (typeof code === 'number' && Number.isFinite(code)) {
    return code;
  }
  if (typeof code === 'string' && code.trim().length > 0) {
    const parsed = Number(code);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  const exitCode = process.exitCode;
  return typeof exitCode === 'number' && Number.isFinite(exitCode) ? exitCode : 0;
}

// pi's interactive shutdown/exit paths call process.exit directly; intercept so the window can stay open.
export function interceptProcessExit(listener: (code: number) => void): ProcessExitInterception {
  const originalExit = process.exit.bind(process);
  let installed: typeof process.exit | null = null;

  const restore = (): void => {
    if (installed !== null && process.exit === installed) {
      process.exit = originalExit;
    }
    installed = null;
  };

  const intercept = (code?: number | string | null): undefined => {
    restore();
    listener(normalizeExitCode(code));
    // Returning instead of exiting lets pi's shutdown promise settle without killing Electron.
    return undefined;
  };

  installed = intercept as typeof process.exit;
  process.exit = installed;
  return { restore };
}
