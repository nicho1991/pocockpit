import { describe, expect, it } from 'vitest';

import {
  loadFailureNotice,
  loadRejectionNotice,
  rendererGoneNotice,
  shouldReportLoadFailure,
  shouldReportRendererGone,
} from '../src/main/load-failure';

describe('loadFailureNotice', () => {
  it('reports the failing URL, error code and description in the log and dialog', () => {
    const url = 'file:///home/user/pocockpit/dist/renderer/index.html';

    expect(
      loadFailureNotice({ url, errorCode: -6, errorDescription: 'ERR_FILE_NOT_FOUND' }),
    ).toEqual({
      logMessage: `[pocockpit] renderer load failed: ${url} (error -6: ERR_FILE_NOT_FOUND)`,
      dialogTitle: 'Pocockpit',
      dialogMessage: `Pocockpit could not load its interface from ${url} (error -6: ERR_FILE_NOT_FOUND).`,
    });
  });
});

describe('rendererGoneNotice', () => {
  it('reports the reason and exit code in the log and dialog', () => {
    expect(rendererGoneNotice({ reason: 'crashed', exitCode: 139 })).toEqual({
      logMessage: '[pocockpit] renderer process gone: reason: crashed, exit code: 139',
      dialogTitle: 'Pocockpit',
      dialogMessage: "Pocockpit's renderer process stopped (reason: crashed, exit code: 139).",
    });
  });
});

describe('loadRejectionNotice', () => {
  it('reports the target and rejection message in the log and dialog', () => {
    expect(
      loadRejectionNotice({ url: 'app://bundle/index.html', message: 'net::ERR_FAILED' }),
    ).toEqual({
      logMessage: '[pocockpit] renderer load rejected: app://bundle/index.html (net::ERR_FAILED)',
      dialogTitle: 'Pocockpit',
      dialogMessage:
        'Pocockpit could not load its interface from app://bundle/index.html (net::ERR_FAILED).',
    });
  });
});

describe('shouldReportLoadFailure', () => {
  it('reports a main frame load failure', () => {
    expect(shouldReportLoadFailure({ isMainFrame: true, errorCode: -6 })).toBe(true);
  });

  it('ignores subframe load failures', () => {
    expect(shouldReportLoadFailure({ isMainFrame: false, errorCode: -6 })).toBe(false);
  });

  it('ignores aborted navigations', () => {
    expect(shouldReportLoadFailure({ isMainFrame: true, errorCode: -3 })).toBe(false);
  });
});

describe('shouldReportRendererGone', () => {
  it('reports a crash on a live window', () => {
    expect(shouldReportRendererGone({ reason: 'crashed', windowDestroyed: false })).toBe(true);
  });

  it('ignores a clean exit during shutdown', () => {
    expect(shouldReportRendererGone({ reason: 'clean-exit', windowDestroyed: false })).toBe(false);
  });

  it('ignores a crash on a destroyed window', () => {
    expect(shouldReportRendererGone({ reason: 'crashed', windowDestroyed: true })).toBe(false);
  });
});
