import { describe, expect, it } from 'vitest';

import { loadFailureNotice, rendererGoneNotice } from '../src/main/load-failure';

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
