import { describe, expect, it } from 'vitest';

import {
  EMPTY_WORKER_SANDBOX_SNAPSHOT,
  SANDBOX_ACTION_TOOL_NAMES,
  SANDBOX_HARNESS_TIMEOUTS_MS,
  SANDBOX_PROMPT_SECTION,
  SANDBOX_PROMPT_SECTION_NAME,
  SANDBOX_PROMPT_TEXT,
  SANDBOX_STATUS_TOOL_NAME,
  SANDBOX_TOOL_NAMES,
  parseWorkerSandboxSnapshot,
  renderSandboxStatus,
  sandboxClickHarnessArgs,
  sandboxDragHarnessArgs,
  sandboxKeyHarnessArgs,
  sandboxLaunchHarnessArgs,
  sandboxOutboxContains,
  sandboxRecordStartHarnessArgs,
  sandboxRecordStopHarnessArgs,
  sandboxRunHarnessArgs,
  sandboxScreenshotHarnessArgs,
  sandboxScrollHarnessArgs,
  sandboxStatusFromSnapshot,
  sandboxStatusText,
  sandboxTypeHarnessArgs,
  sandboxWindowsHarnessArgs,
  validateScreenshotFilename,
  workerSandboxSnapshotFor,
} from '../src/shared/sandbox-agent';
import type { WorkerSandboxSnapshot } from '../src/shared/sandbox-agent';
import { EMPTY_SANDBOX_SNAPSHOT } from '../src/shared/sandbox';
import type { SandboxSnapshot } from '../src/shared/sandbox';

const ENVIRONMENT = { XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/tester' };
const HARNESS_PATH = '/repo/tools/kde-sandbox/kde-harness';

const EXPECTED_PROMPT = `<sandbox>
Sandbox access is provided by Pocockpit tools. Call sandbox_status before live testing.
Only use the sandbox_* tools when it reports usable, and only for this Session's Sandbox.
If it reports not usable, do not do live testing and ask the user to provide a Sandbox;
never try to create, start, stop, terminate, or share a Sandbox yourself, and never touch
another Session's Sandbox.
Use sandbox_screenshot for single-frame checks. When proving multi-step GUI behaviour,
prefer one recording over many screenshots: call sandbox_record_start, drive the Nested
Desktop with the normal launch and input tools, call sandbox_record_stop, and publish the
returned host path immediately with present_artifact.
</sandbox>`;

function snapshot(overrides: Partial<WorkerSandboxSnapshot> = {}): WorkerSandboxSnapshot {
  return {
    attachedName: 'alpha-abc123',
    state: 'live',
    startError: null,
    outboxHostDir: '/home/tester/.cache/kde-sandbox/alpha-abc123/out',
    harnessPath: HARNESS_PATH,
    harnessReason: null,
    environment: ENVIRONMENT,
    ...overrides,
  };
}

function attachedLiveSnapshot(): SandboxSnapshot {
  return {
    inventory: {
      available: true,
      reason: null,
      sandboxes: [
        {
          name: 'alpha-abc123',
          state: 'live',
          podmanState: 'running',
          containerId: 'c1',
          nestedReady: true,
          repoMount: '/projects/alpha',
          outbox: null,
          size: '1280x800',
          createdAt: null,
          runtimeStateDir: '/run/user/1000/kde-sandbox/alpha-abc123',
        },
      ],
    },
    drmAvailable: true,
    drmReason: null,
    harnessAvailable: true,
    refreshedAt: '2026-12-27T00:00:00.000Z',
    attachments: [
      {
        sandboxName: 'alpha-abc123',
        sessionId: 's-1',
        sessionTitle: 'Alpha Session',
        sessionRunning: true,
      },
    ],
    operations: [],
    draftSandboxes: [],
  };
}

describe('sandbox prompt section', () => {
  it('is byte-identical to the canonical #61 text and renders through a sandbox section', () => {
    expect(SANDBOX_PROMPT_SECTION_NAME).toBe('sandbox');
    expect(SANDBOX_PROMPT_TEXT).toBe(EXPECTED_PROMPT);
    expect(
      `<${SANDBOX_PROMPT_SECTION_NAME}>\n${SANDBOX_PROMPT_SECTION}\n</${SANDBOX_PROMPT_SECTION_NAME}>`,
    ).toBe(EXPECTED_PROMPT);
  });

  it('contains no Sandbox Name, Harness path, or live status', () => {
    expect(SANDBOX_PROMPT_TEXT).not.toContain('alpha-abc123');
    expect(SANDBOX_PROMPT_TEXT).not.toContain('kde-harness');
    expect(SANDBOX_PROMPT_TEXT).not.toContain('KDE_SANDBOX_NAME');
    expect(SANDBOX_PROMPT_TEXT).not.toContain('usable: yes');
  });

  it('states the screenshot-vs-recording rule and the record workflow with present_artifact', () => {
    expect(SANDBOX_PROMPT_TEXT).toContain('sandbox_screenshot');
    expect(SANDBOX_PROMPT_TEXT).toContain('single-frame');
    expect(SANDBOX_PROMPT_TEXT).toContain('sandbox_record_start');
    expect(SANDBOX_PROMPT_TEXT).toContain('sandbox_record_stop');
    expect(SANDBOX_PROMPT_TEXT).toContain('present_artifact');
    expect(SANDBOX_PROMPT_TEXT).toMatch(/prefer\s+one recording over many screenshots/i);
    expect(SANDBOX_PROMPT_TEXT).toMatch(/immediately/i);
  });
});

describe('sandbox toolset names', () => {
  it('registers sandbox_status plus the screenshot, recording, and input action tools', () => {
    expect(SANDBOX_STATUS_TOOL_NAME).toBe('sandbox_status');
    expect(SANDBOX_ACTION_TOOL_NAMES).toEqual([
      'sandbox_run',
      'sandbox_launch',
      'sandbox_screenshot',
      'sandbox_record_start',
      'sandbox_record_stop',
      'sandbox_windows',
      'sandbox_click',
      'sandbox_doubleclick',
      'sandbox_drag',
      'sandbox_scroll',
      'sandbox_type',
      'sandbox_key',
    ]);
    expect(SANDBOX_TOOL_NAMES).toHaveLength(13);
    for (const forbidden of [
      'sandbox_start',
      'sandbox_stop',
      'sandbox_terminate',
      'sandbox_list',
      'sandbox_retry',
      'sandbox_record',
    ]) {
      expect(SANDBOX_TOOL_NAMES).not.toContain(forbidden);
    }
  });
});

describe('worker sandbox snapshot projection', () => {
  it('maps an attached Live Sandbox to a usable status with container and Outbox paths', () => {
    const projected = workerSandboxSnapshotFor(attachedLiveSnapshot(), 's-1', {
      path: HARNESS_PATH,
      environment: ENVIRONMENT,
    });
    expect(projected).toEqual({
      attachedName: 'alpha-abc123',
      state: 'live',
      startError: null,
      outboxHostDir: '/home/tester/.cache/kde-sandbox/alpha-abc123/out',
      harnessPath: HARNESS_PATH,
      harnessReason: null,
      environment: ENVIRONMENT,
    });
    expect(sandboxStatusText(projected)).toBe(
      [
        'usable: yes',
        'sandbox: alpha-abc123',
        'state: Live',
        'repo mount: /work',
        'outbox: /out',
        'outbox host dir: /home/tester/.cache/kde-sandbox/alpha-abc123/out',
      ].join('\n'),
    );
  });

  it('maps an unattached Session to no sandbox attached', () => {
    const projected = workerSandboxSnapshotFor(attachedLiveSnapshot(), 'other', {
      path: HARNESS_PATH,
      environment: ENVIRONMENT,
    });
    expect(projected.attachedName).toBeNull();
    expect(sandboxStatusText(projected)).toBe('usable: no\nreason: no sandbox attached');
  });

  it('reports harness unavailable when the Harness CLI is missing', () => {
    const projected = workerSandboxSnapshotFor(attachedLiveSnapshot(), 's-1', {
      path: null,
      environment: ENVIRONMENT,
    });
    expect(sandboxStatusText(projected)).toBe(
      'usable: no\nreason: harness unavailable: Harness is not reachable\nsandbox: alpha-abc123',
    );
  });

  it('reports harness unavailable when inventory cannot be read', () => {
    const snapshotWithoutInventory: SandboxSnapshot = {
      ...attachedLiveSnapshot(),
      inventory: { available: false, reason: 'Podman is not installed.', sandboxes: [] },
    };
    const projected = workerSandboxSnapshotFor(snapshotWithoutInventory, 's-1', {
      path: HARNESS_PATH,
      environment: ENVIRONMENT,
    });
    expect(projected.state).toBe('unavailable');
    expect(sandboxStatusText(projected)).toBe(
      'usable: no\nreason: harness unavailable: Podman is not installed.\nsandbox: alpha-abc123',
    );
  });

  it('returns an unattached snapshot for the empty snapshot', () => {
    const projected = workerSandboxSnapshotFor(EMPTY_SANDBOX_SNAPSHOT, 's-1', {
      path: HARNESS_PATH,
      environment: ENVIRONMENT,
    });
    expect(projected.attachedName).toBeNull();
    expect(sandboxStatusText(projected)).toBe('usable: no\nreason: no sandbox attached');
  });
});

describe('sandbox status decisions at call time', () => {
  it('is usable only when attached and Live', () => {
    const status = sandboxStatusFromSnapshot(snapshot());
    expect(status).toEqual({
      usable: true,
      reason: null,
      sandboxName: 'alpha-abc123',
      outboxHostDir: '/home/tester/.cache/kde-sandbox/alpha-abc123/out',
    });
  });

  it('reports exactly one reason for every non-usable derived state', () => {
    expect(
      sandboxStatusText(snapshot({ attachedName: null, state: null, outboxHostDir: null })),
    ).toBe('usable: no\nreason: no sandbox attached');
    expect(sandboxStatusText(snapshot({ state: 'stopped' }))).toBe(
      'usable: no\nreason: stopped\nsandbox: alpha-abc123',
    );
    expect(sandboxStatusText(snapshot({ state: 'not-ready' }))).toBe(
      'usable: no\nreason: not ready\nsandbox: alpha-abc123',
    );
    expect(sandboxStatusText(snapshot({ state: 'starting' }))).toBe(
      'usable: no\nreason: starting\nsandbox: alpha-abc123',
    );
    expect(sandboxStatusText(snapshot({ state: 'failed', startError: 'image build failed' }))).toBe(
      'usable: no\nreason: start failed: image build failed\nsandbox: alpha-abc123',
    );
    expect(sandboxStatusText(snapshot({ state: 'failed', startError: null }))).toBe(
      'usable: no\nreason: start failed: Start failed.\nsandbox: alpha-abc123',
    );
    expect(sandboxStatusText(snapshot({ state: 'missing' }))).toBe(
      'usable: no\nreason: missing\nsandbox: alpha-abc123',
    );
    expect(sandboxStatusText(snapshot({ state: 'terminating' }))).toBe(
      'usable: no\nreason: not ready\nsandbox: alpha-abc123',
    );
    expect(
      sandboxStatusText(snapshot({ harnessPath: null, harnessReason: 'Harness is not reachable' })),
    ).toBe(
      'usable: no\nreason: harness unavailable: Harness is not reachable\nsandbox: alpha-abc123',
    );
  });

  it('renders the fail-closed reason for a missing Outbox host dir fallback', () => {
    const fallback = snapshot({ outboxHostDir: null });
    expect(renderSandboxStatus(sandboxStatusFromSnapshot(fallback))).toContain(
      'outbox host dir: /home/tester/.cache/kde-sandbox/alpha-abc123/out',
    );
  });
});

describe('worker sandbox snapshot protocol validation', () => {
  it('accepts attached and unattached snapshots', () => {
    expect(parseWorkerSandboxSnapshot(snapshot())).toEqual(snapshot());
    expect(
      parseWorkerSandboxSnapshot({ ...EMPTY_WORKER_SANDBOX_SNAPSHOT, environment: ENVIRONMENT }),
    ).toEqual({ ...EMPTY_WORKER_SANDBOX_SNAPSHOT, environment: ENVIRONMENT });
  });

  it('rejects malformed snapshots', () => {
    const invalid: unknown[] = [
      null,
      'snapshot',
      {},
      { ...snapshot(), attachedName: 'Bad Name' },
      { ...snapshot(), attachedName: '../escape' },
      { ...snapshot(), state: 'unknown' },
      { ...snapshot(), attachedName: null },
      { ...snapshot(), state: null },
      { ...snapshot(), state: 'stopped', attachedName: null, outboxHostDir: null },
      { ...snapshot(), outboxHostDir: '/home/tester/out', attachedName: null, state: null },
      { ...snapshot(), outboxHostDir: 'relative/out' },
      { ...snapshot(), startError: '' },
      { ...snapshot(), state: 'stopped', startError: 'nope' },
      { ...snapshot(), harnessPath: 'kde-harness' },
      { ...snapshot(), harnessReason: '' },
      { ...snapshot(), environment: null },
      { ...snapshot(), environment: { XDG_RUNTIME_DIR: '', HOME: '/home/tester' } },
      { ...snapshot(), environment: { XDG_RUNTIME_DIR: '/run', HOME: 7 } },
    ];
    for (const value of invalid) {
      expect(parseWorkerSandboxSnapshot(value)).toBeNull();
    }
  });
});

describe('sandbox screenshot filename rules', () => {
  it('accepts plain names and appends .png when missing', () => {
    expect(validateScreenshotFilename(undefined)).toEqual({ ok: true, filename: null });
    expect(validateScreenshotFilename('')).toEqual({ ok: true, filename: null });
    expect(validateScreenshotFilename('login.png')).toEqual({ ok: true, filename: 'login.png' });
    expect(validateScreenshotFilename('login')).toEqual({ ok: true, filename: 'login.png' });
    expect(validateScreenshotFilename('login.jpg')).toEqual({
      ok: true,
      filename: 'login.jpg.png',
    });
  });

  it('rejects directories, traversal and absolute paths', () => {
    for (const value of [
      '/tmp/out.png',
      '../out.png',
      'a/b.png',
      'a\\b.png',
      '..',
      '.hidden.png',
      'x\u0000.png',
      7,
    ]) {
      expect(validateScreenshotFilename(value).ok).toBe(false);
    }
  });

  it('builds screenshot args only inside the attached Outbox', () => {
    const outbox = '/home/tester/.cache/kde-sandbox/alpha-abc123/out';
    const defaultArgs = sandboxScreenshotHarnessArgs('alpha-abc123', outbox, {});
    expect(defaultArgs).toEqual({
      ok: true,
      args: ['screenshot', '--name', 'alpha-abc123'],
      timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.screenshot,
      hostPath: null,
    });
    const named = sandboxScreenshotHarnessArgs('alpha-abc123', outbox, { filename: 'login' });
    expect(named).toEqual({
      ok: true,
      args: ['screenshot', '--name', 'alpha-abc123', `${outbox}/login.png`],
      timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.screenshot,
      hostPath: `${outbox}/login.png`,
    });
    expect(sandboxScreenshotHarnessArgs('alpha-abc123', outbox, { filename: '../x.png' }).ok).toBe(
      false,
    );
    expect(sandboxOutboxContains(outbox, `${outbox}/screenshot-1.png`)).toBe(true);
    expect(sandboxOutboxContains(outbox, `${outbox}/../escape.png`)).toBe(false);
    expect(sandboxOutboxContains(outbox, '/tmp/screenshot-1.png')).toBe(false);
  });
});

describe('sandbox record argument rules', () => {
  const outbox = '/home/tester/.cache/kde-sandbox/alpha-abc123/out';

  it('builds record-start defaults and an explicit target inside the Outbox', () => {
    expect(sandboxRecordStartHarnessArgs('alpha-abc123', outbox, {})).toEqual({
      ok: true,
      args: ['record-start', '--name', 'alpha-abc123', '--duration', '30', '--fps', '10'],
      timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.recordStart,
      hostPath: null,
      maxDuration: 30,
      fps: 10,
    });
    expect(
      sandboxRecordStartHarnessArgs('alpha-abc123', outbox, {
        filename: 'flow',
        duration: 5,
        fps: 7,
      }),
    ).toEqual({
      ok: true,
      args: [
        'record-start',
        '--name',
        'alpha-abc123',
        '--duration',
        '5',
        '--fps',
        '7',
        `${outbox}/flow.webm`,
      ],
      timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.recordStart,
      hostPath: `${outbox}/flow.webm`,
      maxDuration: 5,
      fps: 7,
    });
    expect(
      sandboxRecordStartHarnessArgs('alpha-abc123', outbox, { filename: 'clip.webm' }),
    ).toEqual({
      ok: true,
      args: [
        'record-start',
        '--name',
        'alpha-abc123',
        '--duration',
        '30',
        '--fps',
        '10',
        `${outbox}/clip.webm`,
      ],
      timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.recordStart,
      hostPath: `${outbox}/clip.webm`,
      maxDuration: 30,
      fps: 10,
    });
    expect(SANDBOX_HARNESS_TIMEOUTS_MS.recordStart).toBe(30_000);
    expect(SANDBOX_HARNESS_TIMEOUTS_MS.recordStop).toBe(45_000);
  });

  it('accepts the whole duration and fps bounds and rejects out-of-range values', () => {
    expect(sandboxRecordStartHarnessArgs('alpha-abc123', outbox, { duration: 1, fps: 2 }).ok).toBe(
      true,
    );
    expect(
      sandboxRecordStartHarnessArgs('alpha-abc123', outbox, { duration: 30, fps: 15 }).ok,
    ).toBe(true);
    for (const duration of [0, 31, 1.5, -1, '3', null, true]) {
      expect(sandboxRecordStartHarnessArgs('alpha-abc123', outbox, { duration }).ok).toBe(false);
    }
    for (const fps of [1, 16, 2.5, 0, '10', null, false]) {
      expect(sandboxRecordStartHarnessArgs('alpha-abc123', outbox, { fps }).ok).toBe(false);
    }
  });

  it('rejects unsafe and non-webm recording file names', () => {
    for (const filename of [
      '/tmp/out.webm',
      '../out.webm',
      'a/b.webm',
      'a\\b.webm',
      'clip.mp4',
      '.hidden.webm',
      'x\u0000.webm',
      7,
    ]) {
      expect(sandboxRecordStartHarnessArgs('alpha-abc123', outbox, { filename }).ok).toBe(false);
    }
  });

  it('builds record-stop args with the stop timeout and refuses invalid names', () => {
    expect(sandboxRecordStopHarnessArgs('alpha-abc123')).toEqual({
      ok: true,
      args: ['record-stop', '--name', 'alpha-abc123'],
      timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.recordStop,
    });
    expect(sandboxRecordStopHarnessArgs('')).toEqual({
      ok: false,
      error: 'Missing a valid attached Sandbox Name.',
    });
    expect(sandboxRecordStopHarnessArgs('../alpha').ok).toBe(false);
  });
});

describe('Harness action argument mapping', () => {
  it('maps run/launch with container paths, explicit name, -- separator and bounded timeout', () => {
    expect(sandboxRunHarnessArgs('alpha-abc123', { argv: ['ls', '-la', '/work'] })).toEqual({
      ok: true,
      args: ['run', '--name', 'alpha-abc123', '--', 'ls', '-la', '/work'],
      timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.run,
    });
    expect(
      sandboxLaunchHarnessArgs('alpha-abc123', { app: 'kwrite', args: ['/work/notes.txt'] }),
    ).toEqual({
      ok: true,
      args: ['launch', '--name', 'alpha-abc123', '--', 'kwrite', '/work/notes.txt'],
      timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.launch,
    });
    expect(sandboxRunHarnessArgs('alpha-abc123', { argv: [] }).ok).toBe(false);
    expect(sandboxRunHarnessArgs('alpha-abc123', { argv: [''] }).ok).toBe(false);
    expect(sandboxRunHarnessArgs('alpha-abc123', { argv: ['echo', 7] }).ok).toBe(false);
    expect(sandboxLaunchHarnessArgs('alpha-abc123', { app: '' }).ok).toBe(false);
    expect(sandboxLaunchHarnessArgs('alpha-abc123', { app: 'app', args: 'bad' }).ok).toBe(false);
  });

  it('maps pointer and keyboard verbs to the Harness CLI', () => {
    expect(sandboxWindowsHarnessArgs('alpha-abc123')).toEqual({
      ok: true,
      args: ['windows', '--name', 'alpha-abc123'],
      timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.windows,
    });
    expect(sandboxClickHarnessArgs('click', 'alpha-abc123', { x: 10, y: 20 })).toEqual({
      ok: true,
      args: ['click', '--name', 'alpha-abc123', '10', '20'],
      timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.pointer,
    });
    expect(
      sandboxClickHarnessArgs('doubleclick', 'alpha-abc123', { x: 10, y: 20, button: 'right' }),
    ).toEqual({
      ok: true,
      args: ['doubleclick', '--name', 'alpha-abc123', '10', '20', 'right'],
      timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.pointer,
    });
    expect(
      sandboxDragHarnessArgs('alpha-abc123', { x1: 1, y1: 2, x2: 3, y2: 4, button: 'middle' }),
    ).toEqual({
      ok: true,
      args: ['drag', '--name', 'alpha-abc123', '1', '2', '3', '4', 'middle'],
      timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.pointer,
    });
    expect(
      sandboxScrollHarnessArgs('alpha-abc123', { x: 5, y: 6, direction: 'down', steps: 3 }),
    ).toEqual({
      ok: true,
      args: ['scroll', '--name', 'alpha-abc123', '5', '6', 'down', '3'],
      timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.pointer,
    });
    expect(sandboxTypeHarnessArgs('alpha-abc123', { text: 'hello world' })).toEqual({
      ok: true,
      args: ['type', '--name', 'alpha-abc123', 'hello world'],
      timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.keyboard,
    });
    expect(sandboxKeyHarnessArgs('alpha-abc123', { combo: 'ctrl+s' })).toEqual({
      ok: true,
      args: ['key', '--name', 'alpha-abc123', 'ctrl+s'],
      timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.keyboard,
    });
  });

  it('rejects invalid coordinates, buttons, directions, steps, and keyboard input', () => {
    expect(sandboxClickHarnessArgs('click', 'alpha-abc123', { x: -1, y: 0 }).ok).toBe(false);
    expect(sandboxClickHarnessArgs('click', 'alpha-abc123', { x: 1.5, y: 0 }).ok).toBe(false);
    expect(
      sandboxClickHarnessArgs('click', 'alpha-abc123', { x: 1, y: 2, button: 'back' }).ok,
    ).toBe(false);
    expect(sandboxScrollHarnessArgs('alpha-abc123', { x: 1, y: 2, direction: 'diagonal' }).ok).toBe(
      false,
    );
    expect(
      sandboxScrollHarnessArgs('alpha-abc123', { x: 1, y: 2, direction: 'up', steps: 0 }).ok,
    ).toBe(false);
    expect(sandboxTypeHarnessArgs('alpha-abc123', { text: 'line\nbreak' }).ok).toBe(false);
    expect(sandboxTypeHarnessArgs('alpha-abc123', { text: 'caf\u00e9' }).ok).toBe(false);
    expect(sandboxKeyHarnessArgs('alpha-abc123', { combo: 'ctrl+' }).ok).toBe(false);
    expect(sandboxKeyHarnessArgs('alpha-abc123', { combo: '' }).ok).toBe(false);
  });

  it('refuses to build Harness arguments for a non-attached or invalid Sandbox Name', () => {
    expect(sandboxRunHarnessArgs('', { argv: ['ls'] }).ok).toBe(false);
    expect(sandboxWindowsHarnessArgs('../alpha').ok).toBe(false);
    expect(sandboxClickHarnessArgs('click', 'Bad Name', { x: 1, y: 2 }).ok).toBe(false);
  });
});
