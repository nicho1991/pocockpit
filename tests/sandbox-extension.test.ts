import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ExtensionToolContext, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { afterEach, describe, expect, it, vi } from 'vitest';

import sandboxChildExtension from '../src/main/sandbox-child-extension';
import { createSandboxExtension } from '../src/main/sandbox-extension';
import type { SandboxHarnessRequest, SandboxHarnessResult } from '../src/main/sandbox-harness';
import { clearSandboxSnapshotProvider } from '../src/main/sandbox-provider';
import {
  SANDBOX_HARNESS_TIMEOUTS_MS,
  SANDBOX_PROMPT_TEXT,
  SANDBOX_TOOL_NAMES,
} from '../src/shared/sandbox-agent';
import type { WorkerSandboxSnapshot } from '../src/shared/sandbox-agent';
import { createFakeExtensionApi } from './fake-extension-api';
import type { FakeExtensionApi } from './fake-extension-api';

const toolContext = {} as unknown as ExtensionToolContext;
const ENVIRONMENT = { XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/tester' };
const HARNESS_PATH = '/repo/tools/kde-sandbox/kde-harness';
const OUTBOX = '/home/tester/.cache/kde-sandbox/alpha-abc123/out';

const registrationMock = vi.hoisted(() => ({
  registerRequiredChildExtensions: vi.fn(() => ({ dispose: vi.fn() })),
}));

vi.mock('pi-subagents/required-child-extensions', () => registrationMock);

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
  clearSandboxSnapshotProvider();
  registrationMock.registerRequiredChildExtensions.mockClear();
});

function liveSnapshot(overrides: Partial<WorkerSandboxSnapshot> = {}): WorkerSandboxSnapshot {
  return {
    attachedName: 'alpha-abc123',
    state: 'live',
    startError: null,
    outboxHostDir: OUTBOX,
    harnessPath: HARNESS_PATH,
    harnessReason: null,
    environment: ENVIRONMENT,
    ...overrides,
  };
}

function okResult(overrides: Partial<SandboxHarnessResult> = {}): SandboxHarnessResult {
  return { ok: true, exitCode: 0, stdout: '', stderr: '', timedOut: false, ...overrides };
}

interface FakeHarness {
  readonly requests: SandboxHarnessRequest[];
  readonly runner: (request: SandboxHarnessRequest) => Promise<SandboxHarnessResult>;
  result: SandboxHarnessResult;
  error: Error | null;
}

function createFakeHarness(): FakeHarness {
  const requests: SandboxHarnessRequest[] = [];
  const fake: FakeHarness = {
    requests,
    result: okResult(),
    error: null,
    runner: (request) => {
      requests.push(request);
      if (fake.error !== null) {
        return Promise.reject(fake.error);
      }
      return Promise.resolve(fake.result);
    },
  };
  return fake;
}

interface HarnessedExtension {
  readonly fake: FakeExtensionApi;
  readonly harness: FakeHarness;
  readonly tools: ReadonlyMap<string, ToolDefinition>;
  snapshot: WorkerSandboxSnapshot;
}

async function mountExtension(
  initial: WorkerSandboxSnapshot = liveSnapshot(),
): Promise<HarnessedExtension> {
  const fake = createFakeExtensionApi();
  const harness = createFakeHarness();
  const state: { snapshot: WorkerSandboxSnapshot } = { snapshot: initial };
  const factory = createSandboxExtension({
    readSnapshot: () => state.snapshot,
    runHarness: harness.runner,
  });
  await factory(fake.api);
  const tools = new Map(fake.registered.map((tool) => [tool.name, tool]));
  return {
    fake,
    harness,
    tools,
    get snapshot() {
      return state.snapshot;
    },
    set snapshot(value: WorkerSandboxSnapshot) {
      state.snapshot = value;
    },
  };
}

function resultText(result: {
  readonly content: readonly { readonly type: string; readonly text?: string }[];
}): string {
  return result.content.map((entry) => (typeof entry.text === 'string' ? entry.text : '')).join('');
}

async function runTool(
  mounted: HarnessedExtension,
  name: string,
  params: Record<string, unknown> = {},
): Promise<Awaited<ReturnType<ToolDefinition['execute']>>> {
  const tool = mounted.tools.get(name);
  if (tool === undefined) {
    throw new Error(`tool ${name} was not registered`);
  }
  return tool.execute('call-1', params, undefined, undefined, toolContext);
}

function renderPromptSection(sections: Record<string, string>): string {
  const content = sections['sandbox'];
  return content === undefined ? '' : `<sandbox>\n${content}\n</sandbox>`;
}

const ACTION_PARAMS: Readonly<Record<string, Record<string, unknown>>> = {
  sandbox_run: { argv: ['ls', '/work'] },
  sandbox_launch: { app: 'kwrite', args: ['/work/notes.txt'] },
  sandbox_screenshot: { filename: 'screen' },
  sandbox_record_start: { duration: 2 },
  sandbox_record_stop: {},
  sandbox_windows: {},
  sandbox_a11y: {},
  sandbox_click: { x: 10, y: 20 },
  sandbox_doubleclick: { x: 10, y: 20, button: 'right' },
  sandbox_drag: { x1: 1, y1: 2, x2: 3, y2: 4 },
  sandbox_scroll: { x: 5, y: 6, direction: 'down', steps: 2 },
  sandbox_type: { text: 'hello' },
  sandbox_key: { combo: 'ctrl+s' },
};

describe('Sandbox pi extension registration', () => {
  it('always registers sandbox_status plus the thirteen action tools', async () => {
    const mounted = await mountExtension();
    expect([...mounted.tools.keys()]).toEqual([...SANDBOX_TOOL_NAMES]);
    expect(mounted.fake.registered).toHaveLength(14);
    for (const name of ['sandbox_start', 'sandbox_stop', 'sandbox_terminate', 'sandbox_list']) {
      expect(mounted.tools.has(name)).toBe(false);
    }
  });

  it('never sends a custom message or transcript entry', async () => {
    const mounted = await mountExtension();
    expect(mounted.fake.sentMessages).toEqual([]);
    expect(mounted.fake.appended).toEqual([]);
    mounted.snapshot = liveSnapshot({ state: 'stopped' });
    await runTool(mounted, 'sandbox_status');
    expect(mounted.fake.sentMessages).toEqual([]);
  });

  it('keeps tool descriptions free of lifecycle verbs and Harness CLI env', async () => {
    const mounted = await mountExtension();
    for (const tool of mounted.tools.values()) {
      expect(tool.description).not.toContain('KDE_SANDBOX_NAME');
      expect(tool.description).not.toContain('kde-harness');
    }
  });
});

describe('Sandbox prompt section injection', () => {
  it('sets the exact byte-identical <sandbox> section on every run via before_agent_start', async () => {
    const mounted = await mountExtension();
    const handler = mounted.fake.beforeAgentStartHandler;
    expect(handler).toBeDefined();
    const first = {
      systemPrompt: 'base prompt',
      systemPromptOptions: { sections: {} as Record<string, string> },
    };
    expect(await handler?.(first, {})).toBeUndefined();
    expect(renderPromptSection(first.systemPromptOptions.sections)).toBe(SANDBOX_PROMPT_TEXT);
    expect(first.systemPrompt).toBe('base prompt');

    mounted.snapshot = liveSnapshot({ state: 'stopped' });
    const second = {
      systemPrompt: 'base prompt',
      systemPromptOptions: { sections: {} as Record<string, string> },
    };
    await handler?.(second, {});
    expect(renderPromptSection(second.systemPromptOptions.sections)).toBe(
      renderPromptSection(first.systemPromptOptions.sections),
    );

    mounted.snapshot = liveSnapshot({ attachedName: null, state: null, outboxHostDir: null });
    const third = {
      systemPrompt: 'base prompt',
      systemPromptOptions: { sections: {} as Record<string, string> },
    };
    await handler?.(third, {});
    expect(renderPromptSection(third.systemPromptOptions.sections)).toBe(SANDBOX_PROMPT_TEXT);
  });
});

describe('fail-closed tool decisions', () => {
  const nonUsableStates: readonly {
    readonly label: string;
    readonly snapshot: WorkerSandboxSnapshot;
  }[] = [
    {
      label: 'no attachment',
      snapshot: liveSnapshot({ attachedName: null, state: null, outboxHostDir: null }),
    },
    { label: 'stopped', snapshot: liveSnapshot({ state: 'stopped' }) },
    { label: 'not ready', snapshot: liveSnapshot({ state: 'not-ready' }) },
    { label: 'starting', snapshot: liveSnapshot({ state: 'starting' }) },
    {
      label: 'start failed',
      snapshot: liveSnapshot({ state: 'failed', startError: 'build exploded' }),
    },
    { label: 'missing', snapshot: liveSnapshot({ state: 'missing' }) },
    {
      label: 'harness unavailable',
      snapshot: liveSnapshot({ harnessPath: null, harnessReason: 'Harness is not reachable' }),
    },
    { label: 'terminating', snapshot: liveSnapshot({ state: 'terminating' }) },
  ];

  for (const { label, snapshot } of nonUsableStates) {
    it(`fails closed with the same sandbox_status result for ${label}`, async () => {
      const mounted = await mountExtension(snapshot);
      const statusResult = await runTool(mounted, 'sandbox_status');
      const statusText = resultText(statusResult);
      expect(statusText.startsWith('usable: no\nreason: ')).toBe(true);
      expect(statusResult.isError).toBeUndefined();

      for (const name of Object.keys(ACTION_PARAMS)) {
        const result = await runTool(mounted, name, ACTION_PARAMS[name]);
        expect(resultText(result)).toBe(statusText);
        expect(result.isError).toBe(true);
      }
      expect(mounted.harness.requests).toEqual([]);
    });
  }

  it('fails closed when the snapshot changes mid-Session before the next call', async () => {
    const mounted = await mountExtension();
    const before = await runTool(mounted, 'sandbox_windows');
    expect(before.isError).toBeUndefined();
    expect(mounted.harness.requests).toHaveLength(1);
    expect(resultText(before)).toContain('action: sandbox_windows');

    mounted.snapshot = liveSnapshot({ state: 'stopped' });
    const after = await runTool(mounted, 'sandbox_windows');
    expect(after.isError).toBe(true);
    expect(resultText(after)).toBe('usable: no\nreason: stopped\nsandbox: alpha-abc123');
    expect(mounted.harness.requests).toHaveLength(1);
  });

  it('reports usable status details when attached and Live', async () => {
    const mounted = await mountExtension();
    const result = await runTool(mounted, 'sandbox_status');
    expect(result.isError).toBeUndefined();
    expect(resultText(result)).toBe(
      [
        'usable: yes',
        'sandbox: alpha-abc123',
        'state: Live',
        'repo mount: /work',
        'outbox: /out',
        `outbox host dir: ${OUTBOX}`,
      ].join('\n'),
    );
    expect(result.details).toEqual({ usable: true, sandboxName: 'alpha-abc123' });
  });
});

describe('Harness action mapping when usable', () => {
  it('always passes the explicit attached Sandbox Name and a bounded timeout', async () => {
    const mounted = await mountExtension();
    await runTool(mounted, 'sandbox_run', { argv: ['ls', '/work'] });
    await runTool(mounted, 'sandbox_launch', { app: 'kwrite', args: ['/work/notes.txt'] });
    await runTool(mounted, 'sandbox_screenshot', { filename: 'login' });
    await runTool(mounted, 'sandbox_windows');
    await runTool(mounted, 'sandbox_click', { x: 10, y: 20 });
    await runTool(mounted, 'sandbox_doubleclick', { x: 10, y: 20, button: 'right' });
    await runTool(mounted, 'sandbox_drag', { x1: 1, y1: 2, x2: 3, y2: 4 });
    await runTool(mounted, 'sandbox_scroll', { x: 5, y: 6, direction: 'down', steps: 2 });
    await runTool(mounted, 'sandbox_type', { text: 'hello' });
    await runTool(mounted, 'sandbox_key', { combo: 'ctrl+s' });
    mounted.harness.result = okResult({
      stdout: `${JSON.stringify({
        sandbox: 'alpha-abc123',
        hostPath: `${OUTBOX}/record-1.webm`,
        maxDuration: 3,
        duration: 3,
        fps: 10,
        frames: 30,
      })}\n`,
    });
    await runTool(mounted, 'sandbox_record_start', { duration: 3 });
    await runTool(mounted, 'sandbox_record_stop');

    expect(mounted.harness.requests).toHaveLength(12);
    for (const request of mounted.harness.requests) {
      expect(request.harnessPath).toBe(HARNESS_PATH);
      expect(request.environment).toEqual(ENVIRONMENT);
      expect(request.args.slice(0, 3)).toEqual([request.args[0], '--name', 'alpha-abc123']);
      expect(request.timeoutMs).toBeGreaterThan(0);
      expect(request.timeoutMs).toBeLessThanOrEqual(120_000);
      expect(request.args.join(' ')).not.toContain('KDE_SANDBOX_NAME');
    }
    expect(mounted.harness.requests.map((request) => request.args)).toEqual([
      ['run', '--name', 'alpha-abc123', '--', 'ls', '/work'],
      ['launch', '--name', 'alpha-abc123', '--', 'kwrite', '/work/notes.txt'],
      ['screenshot', '--name', 'alpha-abc123', `${OUTBOX}/login.png`],
      ['windows', '--name', 'alpha-abc123'],
      ['click', '--name', 'alpha-abc123', '10', '20'],
      ['doubleclick', '--name', 'alpha-abc123', '10', '20', 'right'],
      ['drag', '--name', 'alpha-abc123', '1', '2', '3', '4'],
      ['scroll', '--name', 'alpha-abc123', '5', '6', 'down', '2'],
      ['type', '--name', 'alpha-abc123', 'hello'],
      ['key', '--name', 'alpha-abc123', 'ctrl+s'],
      ['record-start', '--name', 'alpha-abc123', '--duration', '3', '--fps', '10'],
      ['record-stop', '--name', 'alpha-abc123'],
    ]);
    expect(mounted.harness.requests.map((request) => request.timeoutMs)).toEqual([
      SANDBOX_HARNESS_TIMEOUTS_MS.run,
      SANDBOX_HARNESS_TIMEOUTS_MS.launch,
      SANDBOX_HARNESS_TIMEOUTS_MS.screenshot,
      SANDBOX_HARNESS_TIMEOUTS_MS.windows,
      SANDBOX_HARNESS_TIMEOUTS_MS.pointer,
      SANDBOX_HARNESS_TIMEOUTS_MS.pointer,
      SANDBOX_HARNESS_TIMEOUTS_MS.pointer,
      SANDBOX_HARNESS_TIMEOUTS_MS.pointer,
      SANDBOX_HARNESS_TIMEOUTS_MS.keyboard,
      SANDBOX_HARNESS_TIMEOUTS_MS.keyboard,
      SANDBOX_HARNESS_TIMEOUTS_MS.recordStart,
      SANDBOX_HARNESS_TIMEOUTS_MS.recordStop,
    ]);
  });

  it('returns run exit code, stdout, and stderr', async () => {
    const mounted = await mountExtension();
    mounted.harness.result = okResult({ stdout: 'out line\n', stderr: 'warn line\n' });
    const result = await runTool(mounted, 'sandbox_run', { argv: ['ls', '/work'] });
    expect(result.isError).toBeUndefined();
    expect(resultText(result)).toContain('exit code: 0');
    expect(resultText(result)).toContain('stdout:\nout line');
    expect(resultText(result)).toContain('stderr:\nwarn line');

    mounted.harness.result = {
      ok: false,
      exitCode: 2,
      stdout: 'partial\n',
      stderr: 'boom\n',
      timedOut: false,
    };
    const failed = await runTool(mounted, 'sandbox_run', { argv: ['false'] });
    expect(failed.isError).toBe(true);
    expect(resultText(failed)).toContain('exit code: 2');
    expect(resultText(failed)).toContain('boom');
  });

  it('returns Harness JSON for launch and windows', async () => {
    const mounted = await mountExtension();
    const payload = JSON.stringify({
      sandbox: 'alpha-abc123',
      pid: 123,
      window: {
        title: 'KWrite',
        app_id: 'org.kde.kwrite',
        rect: { x: 0, y: 0, width: 800, height: 600 },
        pid: 123,
      },
      log_path: '/home/tester/.cache/kde-sandbox/alpha-abc123/logs/launch-1.log',
    });
    mounted.harness.result = okResult({ stdout: `${payload}\n` });
    const launched = await runTool(mounted, 'sandbox_launch', { app: 'kwrite' });
    expect(launched.isError).toBeUndefined();
    expect(resultText(launched)).toContain('pid');
    expect(resultText(launched)).toContain('log_path');

    mounted.harness.result = okResult({ stdout: '[{"title":"KWrite"}]' });
    const windows = await runTool(mounted, 'sandbox_windows');
    expect(windows.isError).toBeUndefined();
    expect(resultText(windows)).toContain('[{"title":"KWrite"}]');
  });

  it('maps sandbox_a11y to the a11y verb and renders compact text', async () => {
    const mounted = await mountExtension();
    mounted.harness.result = okResult({
      stdout: `${JSON.stringify({
        origin: 'window',
        truncated: false,
        windows: [
          {
            app: 'kwrite',
            title: 'Welcome — KWrite',
            rect: { x: 0, y: 0, width: 640, height: 480 },
            nodes: [
              { role: 'push button', name: 'New project', x: 420, y: 95, width: 24, height: 24 },
              { role: 'text field', name: 'Name', text: 'Acme', x: 1, y: 2, width: 3, height: 4 },
            ],
          },
        ],
      })}\n`,
    });
    const result = await runTool(mounted, 'sandbox_a11y', { window: 'kwrite', maxChars: 4000 });
    expect(result.isError).toBeUndefined();
    expect(mounted.harness.requests).toHaveLength(1);
    expect(mounted.harness.requests[0]?.args).toEqual([
      'a11y',
      '--name',
      'alpha-abc123',
      '--window',
      'kwrite',
      '--max-chars',
      '4000',
    ]);
    expect(mounted.harness.requests[0]?.timeoutMs).toBe(SANDBOX_HARNESS_TIMEOUTS_MS.a11y);
    expect(resultText(result)).toBe(
      [
        'sandbox: alpha-abc123',
        'window "Welcome — KWrite" (kwrite) rect @0,0 640x480',
        '  push button "New project" @420,95 24x24',
        '  text field "Name" "Acme" @1,2 3x4',
      ].join('\n'),
    );
  });

  it('surfaces a11y harness failures and malformed payloads as errors', async () => {
    const mounted = await mountExtension();
    mounted.harness.result = {
      ok: false,
      exitCode: 1,
      stdout: '',
      stderr: 'Error: a11y failed in Sandbox',
      timedOut: false,
    };
    const failed = await runTool(mounted, 'sandbox_a11y', {});
    expect(failed.isError).toBe(true);
    expect(resultText(failed)).toContain('action: sandbox_a11y');
    expect(resultText(failed)).toContain('a11y failed in Sandbox');

    mounted.harness.result = okResult({ stdout: 'not json\n' });
    const weird = await runTool(mounted, 'sandbox_a11y', {});
    expect(weird.isError).toBe(true);
    expect(resultText(weird)).toContain('unexpected a11y output: not json');
  });

  it('returns the host PNG path inside the Outbox for present_artifact', async () => {
    const mounted = await mountExtension();
    mounted.harness.result = okResult({ stdout: `${OUTBOX}/login.png\n` });
    const result = await runTool(mounted, 'sandbox_screenshot', { filename: 'login' });
    expect(result.isError).toBeUndefined();
    expect(resultText(result)).toContain(`host path: ${OUTBOX}/login.png`);
    expect(result.details).toEqual({
      usable: true,
      sandboxName: 'alpha-abc123',
      hostPath: `${OUTBOX}/login.png`,
    });

    mounted.harness.result = okResult({ stdout: `${OUTBOX}/screenshot-1.png\n` });
    const unnamed = await runTool(mounted, 'sandbox_screenshot', {});
    expect(unnamed.isError).toBeUndefined();
    expect(resultText(unnamed)).toContain(`host path: ${OUTBOX}/screenshot-1.png`);
  });

  it('rejects a screenshot that escapes the attached Outbox and rejects unsafe filenames', async () => {
    const mounted = await mountExtension();
    mounted.harness.result = okResult({ stdout: '/tmp/escaped.png\n' });
    const escaped = await runTool(mounted, 'sandbox_screenshot', {});
    expect(escaped.isError).toBe(true);
    expect(resultText(escaped)).toContain('Outbox');

    const traversal = await runTool(mounted, 'sandbox_screenshot', { filename: '../out.png' });
    expect(traversal.isError).toBe(true);
    expect(mounted.harness.requests).toHaveLength(1);
  });

  it('registers record start and stop with sequential workflow descriptions that tell the agent to publish', async () => {
    const mounted = await mountExtension();
    const start = mounted.tools.get('sandbox_record_start');
    const stop = mounted.tools.get('sandbox_record_stop');
    expect(start).toBeDefined();
    expect(stop).toBeDefined();
    expect(start?.label).toBe('Sandbox record start');
    expect(stop?.label).toBe('Sandbox record stop');
    expect(start?.executionMode).toBe('sequential');
    expect(stop?.executionMode).toBe('sequential');
    for (const tool of [start, stop]) {
      expect(tool?.description).toContain('silent');
      expect(tool?.description).toContain('sandbox_record_start');
      expect(tool?.description).toContain('sandbox_record_stop');
      expect(tool?.description).toContain('sandbox_screenshot');
      expect(tool?.description).toContain('single-frame');
      expect(tool?.description).toContain('present_artifact');
      expect(tool?.description).toMatch(/drive/i);
      expect(tool?.description).toMatch(/immediately/i);
      expect(tool?.promptSnippet?.length ?? 0).toBeGreaterThan(0);
    }
  });

  it('starts a recording inside the Outbox and returns promptly with host path, ceiling and fps', async () => {
    const mounted = await mountExtension();
    mounted.harness.result = okResult({
      stdout: `${JSON.stringify({
        sandbox: 'alpha-abc123',
        hostPath: `${OUTBOX}/flow.webm`,
        maxDuration: 5,
        fps: 7,
      })}\n`,
    });
    const result = await runTool(mounted, 'sandbox_record_start', {
      filename: 'flow',
      duration: 5,
      fps: 7,
    });
    expect(result.isError).toBeUndefined();
    expect(mounted.harness.requests).toEqual([
      {
        harnessPath: HARNESS_PATH,
        args: [
          'record-start',
          '--name',
          'alpha-abc123',
          '--duration',
          '5',
          '--fps',
          '7',
          `${OUTBOX}/flow.webm`,
        ],
        environment: ENVIRONMENT,
        timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.recordStart,
      },
    ]);
    expect(resultText(result)).toContain(`host path: ${OUTBOX}/flow.webm`);
    expect(resultText(result)).toContain('duration ceiling: 5s');
    expect(resultText(result)).toContain('fps: 7');
    expect(result.details).toEqual({
      usable: true,
      sandboxName: 'alpha-abc123',
      hostPath: `${OUTBOX}/flow.webm`,
      maxDuration: 5,
      fps: 7,
    });
    expect(mounted.fake.sentMessages).toEqual([]);
    expect(mounted.fake.appended).toEqual([]);
  });

  it('defaults to the Harness record-<N>.webm path and rejects validation failures before spawning', async () => {
    const mounted = await mountExtension();
    mounted.harness.result = okResult({
      stdout: `${JSON.stringify({
        sandbox: 'alpha-abc123',
        hostPath: `${OUTBOX}/record-1.webm`,
        maxDuration: 30,
        fps: 10,
      })}\n`,
    });
    const unnamed = await runTool(mounted, 'sandbox_record_start', {});
    expect(unnamed.isError).toBeUndefined();
    expect(resultText(unnamed)).toContain(`host path: ${OUTBOX}/record-1.webm`);
    expect(mounted.harness.requests[0]?.args).toEqual([
      'record-start',
      '--name',
      'alpha-abc123',
      '--duration',
      '30',
      '--fps',
      '10',
    ]);
    mounted.harness.requests.splice(0);
    for (const params of [
      { duration: 0 },
      { duration: 31 },
      { fps: 1 },
      { fps: 16 },
      { filename: '../escape.webm' },
      { filename: '/tmp/clip.webm' },
      { filename: 'clip.mp4' },
    ]) {
      const result = await runTool(mounted, 'sandbox_record_start', params);
      expect(result.isError).toBe(true);
      expect(resultText(result)).toContain('not run');
    }
    expect(mounted.harness.requests).toEqual([]);
  });

  it('surfaces start failures and rejects an escaped Outbox path or malformed output', async () => {
    const mounted = await mountExtension();
    mounted.harness.result = {
      ok: false,
      exitCode: 1,
      stdout: '',
      stderr: 'a recording is already in progress in Sandbox alpha-abc123; stop it first\n',
      timedOut: false,
    };
    const active = await runTool(mounted, 'sandbox_record_start', {});
    expect(active.isError).toBe(true);
    expect(resultText(active)).toContain('recording is already in progress');

    mounted.harness.result = okResult({
      stdout: `${JSON.stringify({ sandbox: 'alpha-abc123', hostPath: '/tmp/escaped.webm', maxDuration: 3, fps: 10 })}\n`,
    });
    const escaped = await runTool(mounted, 'sandbox_record_start', { duration: 3 });
    expect(escaped.isError).toBe(true);
    expect(resultText(escaped)).toContain('Outbox');

    mounted.harness.result = okResult({ stdout: 'not json\n' });
    const malformed = await runTool(mounted, 'sandbox_record_start', {});
    expect(malformed.isError).toBe(true);
    expect(resultText(malformed)).toContain('sandbox_record_start');
    expect(resultText(malformed)).toContain('unexpected');
  });

  it('stops a recording, finalises inside the Outbox, and returns actual duration, fps, and frames', async () => {
    const mounted = await mountExtension();
    mounted.harness.result = okResult({
      stdout: `${JSON.stringify({
        sandbox: 'alpha-abc123',
        hostPath: `${OUTBOX}/flow.webm`,
        duration: 4.7,
        fps: 7,
        frames: 33,
      })}\n`,
    });
    const result = await runTool(mounted, 'sandbox_record_stop');
    expect(result.isError).toBeUndefined();
    expect(mounted.harness.requests).toEqual([
      {
        harnessPath: HARNESS_PATH,
        args: ['record-stop', '--name', 'alpha-abc123'],
        environment: ENVIRONMENT,
        timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.recordStop,
      },
    ]);
    expect(resultText(result)).toContain(`host path: ${OUTBOX}/flow.webm`);
    expect(resultText(result)).toContain('duration: 4.7s');
    expect(resultText(result)).toContain('fps: 7');
    expect(resultText(result)).toContain('frames: 33');
    expect(result.details).toEqual({
      usable: true,
      sandboxName: 'alpha-abc123',
      hostPath: `${OUTBOX}/flow.webm`,
      duration: 4.7,
      fps: 7,
      frames: 33,
    });
    expect(mounted.fake.sentMessages).toEqual([]);
    expect(mounted.fake.appended).toEqual([]);
  });

  it('fails clearly when stop has no recording in progress or reports an escaped path', async () => {
    const mounted = await mountExtension();
    mounted.harness.result = {
      ok: false,
      exitCode: 1,
      stdout: '',
      stderr:
        'no recording in progress in Sandbox alpha-abc123; start one with: kde-harness record-start --name alpha-abc123\n',
      timedOut: false,
    };
    const stopped = await runTool(mounted, 'sandbox_record_stop');
    expect(stopped.isError).toBe(true);
    expect(resultText(stopped)).toContain('no recording in progress');

    mounted.harness.result = okResult({
      stdout: `${JSON.stringify({ sandbox: 'alpha-abc123', hostPath: '/tmp/escaped.webm', duration: 5, fps: 7, frames: 35 })}\n`,
    });
    const escaped = await runTool(mounted, 'sandbox_record_stop');
    expect(escaped.isError).toBe(true);
    expect(resultText(escaped)).toContain('Outbox');

    mounted.harness.result = okResult({
      stdout: `${JSON.stringify({ hostPath: `${OUTBOX}/clip.webm` })}\n`,
    });
    const incomplete = await runTool(mounted, 'sandbox_record_stop');
    expect(incomplete.isError).toBe(true);
    expect(resultText(incomplete)).toContain('sandbox_record_stop');
    expect(resultText(incomplete)).toContain('unexpected');
  });

  it('surfaces stop timeouts and recorder failures through the Harness result path', async () => {
    const mounted = await mountExtension();
    mounted.harness.result = { ok: false, exitCode: null, stdout: '', stderr: '', timedOut: true };
    const timedOut = await runTool(mounted, 'sandbox_record_stop');
    expect(timedOut.isError).toBe(true);
    expect(resultText(timedOut)).toContain('timed out after');
    expect(resultText(timedOut)).toContain('45000ms');

    mounted.harness.result = {
      ok: false,
      exitCode: 1,
      stdout: '',
      stderr:
        'capture failed in Sandbox alpha-abc123: KWin ScreenShot2 CaptureWorkspace failed: nested KWin is not reachable; the Nested Desktop may have exited or lack screenshot permission. The Nested Desktop may have exited; stop and start it again: kde-harness stop --name alpha-abc123 && kde-harness start --name alpha-abc123 ...\n',
      timedOut: false,
    };
    const failed = await runTool(mounted, 'sandbox_record_stop');
    expect(failed.isError).toBe(true);
    expect(resultText(failed)).toContain('capture failed');
    expect(resultText(failed)).toContain('stop and start it again');
    expect(resultText(failed)).toContain('kde-harness stop --name alpha-abc123');
  });

  it('fails closed on Harness errors and timeouts without escaping the Sandbox boundary', async () => {
    const mounted = await mountExtension();
    mounted.harness.result = {
      ok: false,
      exitCode: 1,
      stdout: '',
      stderr: 'no Sandbox named alpha-abc123; start it first\n',
      timedOut: false,
    };
    const failed = await runTool(mounted, 'sandbox_click', { x: 1, y: 2 });
    expect(failed.isError).toBe(true);
    expect(resultText(failed)).toContain('exit code: 1');
    expect(resultText(failed)).toContain('no Sandbox named');

    mounted.harness.result = {
      ok: false,
      exitCode: null,
      stdout: '',
      stderr: '',
      timedOut: true,
    };
    const timedOut = await runTool(mounted, 'sandbox_launch', { app: 'kwrite' });
    expect(timedOut.isError).toBe(true);
    expect(resultText(timedOut)).toContain('timed out after');
    expect(resultText(timedOut)).toContain('30000ms');

    mounted.harness.error = new Error('spawn ENOENT');
    const crashed = await runTool(mounted, 'sandbox_status');
    expect(crashed.isError).toBeUndefined();
    const spawnFailed = await runTool(mounted, 'sandbox_windows');
    expect(spawnFailed.isError).toBe(true);
    expect(resultText(spawnFailed)).toContain('spawn ENOENT');
  });

  it('rejects malformed action arguments without calling the Harness', async () => {
    const mounted = await mountExtension();
    const bad = await runTool(mounted, 'sandbox_click', { x: -1, y: 2 });
    expect(bad.isError).toBe(true);
    expect(resultText(bad)).toContain('not run');
    const badType = await runTool(mounted, 'sandbox_type', { text: 'line\nbreak' });
    expect(badType.isError).toBe(true);
    expect(mounted.harness.requests).toEqual([]);
  });
});

describe('subagent sharing', () => {
  it('registers the Session toolset into child Sessions from the shared snapshot provider', async () => {
    const parent = await mountExtension();
    const childFake = createFakeExtensionApi();
    sandboxChildExtension(childFake.api);
    const childTools = new Map(childFake.registered.map((tool) => [tool.name, tool]));
    expect([...childTools.keys()]).toEqual([...SANDBOX_TOOL_NAMES]);
    expect(childTools.has('current_project')).toBe(false);
    expect(childTools.has('all_projects')).toBe(false);
    expect(childTools.has('project_notes')).toBe(false);
    expect(childTools.has('project_tldr')).toBe(false);
    expect(childTools.has('refresh_project_tldr')).toBe(false);
    expect(parent.tools.size).toBe(14);

    const childStatus = childTools.get('sandbox_status');
    const childWindows = childTools.get('sandbox_windows');
    if (childStatus === undefined || childWindows === undefined) {
      throw new Error('child sandbox tools were not registered');
    }
    const status = await childStatus.execute('call-1', {}, undefined, undefined, toolContext);
    expect(resultText(status)).toContain('usable: yes');
    expect(resultText(status)).toContain('sandbox: alpha-abc123');

    parent.snapshot = liveSnapshot({ state: 'stopped' });
    const closed = await childWindows.execute('call-2', {}, undefined, undefined, toolContext);
    expect(closed.isError).toBe(true);
    expect(resultText(closed)).toBe('usable: no\nreason: stopped\nsandbox: alpha-abc123');

    const event = {
      systemPrompt: 'base',
      systemPromptOptions: { sections: {} as Record<string, string> },
    };
    await childFake.beforeAgentStartHandler?.(event, {});
    expect(renderPromptSection(event.systemPromptOptions.sections)).toBe(SANDBOX_PROMPT_TEXT);
    expect(event.systemPromptOptions.sections['projects']).toBeUndefined();
    expect(childFake.sentMessages).toEqual([]);
  });

  it('fails closed in a child Session when no parent provider is registered', async () => {
    clearSandboxSnapshotProvider();
    const childFake = createFakeExtensionApi();
    sandboxChildExtension(childFake.api);
    const status = childFake.registered.find((tool) => tool.name === 'sandbox_status');
    if (status === undefined) {
      throw new Error('child sandbox_status was not registered');
    }
    const result = await status.execute('call-1', {}, undefined, undefined, toolContext);
    expect(resultText(result)).toBe('usable: no\nreason: no sandbox attached');
  });

  it('registers the built child extension path with pi-subagents on session_start', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'pocockpit-sandbox-child-'));
    cleanups.push(() => {
      rmSync(directory, { recursive: true, force: true });
    });
    const extensionPath = path.join(directory, 'sandbox-child-extension.js');
    writeFileSync(extensionPath, 'module.exports = () => undefined;\n');
    const fake = createFakeExtensionApi();
    const harness = createFakeHarness();
    await createSandboxExtension({
      readSnapshot: liveSnapshot,
      runHarness: harness.runner,
      childExtensionPath: extensionPath,
    })(fake.api);
    const dispose = vi.fn();
    registrationMock.registerRequiredChildExtensions.mockReturnValueOnce({ dispose });
    await Promise.resolve(
      fake.startHandler?.({}, { sessionManager: { getSessionId: () => 'session-1' } }),
    );
    expect(registrationMock.registerRequiredChildExtensions).toHaveBeenCalledWith({
      sessionId: 'session-1',
      extensions: [{ id: 'pocockpit-sandbox', path: extensionPath }],
    });
    await Promise.resolve(fake.shutdownHandler?.({}, {}));
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});
