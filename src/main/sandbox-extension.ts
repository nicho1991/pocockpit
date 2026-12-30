import { realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type {
  AgentToolResult,
  ExtensionAPI,
  ExtensionFactory,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { Static, TLiteral, TSchema } from 'typebox';

import {
  SANDBOX_CONTAINER_OUTBOX,
  SANDBOX_CONTAINER_REPO_MOUNT,
  SANDBOX_PROMPT_SECTION,
  SANDBOX_PROMPT_SECTION_NAME,
  SANDBOX_STATUS_TOOL_NAME,
  renderSandboxStatus,
  renderSandboxA11y,
  sandboxA11yHarnessArgs,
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
  sandboxTypeHarnessArgs,
  sandboxWindowsHarnessArgs,
} from '../shared/sandbox-agent';
import type {
  SandboxActionToolName,
  SandboxArgsResult,
  SandboxToolStatus,
  WorkerSandboxSnapshot,
} from '../shared/sandbox-agent';
import type { SandboxEnvironment } from '../shared/sandbox';
import { createSandboxHarnessRunner, sanitizeHarnessErrorText } from './sandbox-harness';
import type {
  SandboxHarnessRequest,
  SandboxHarnessResult,
  SandboxHarnessRunner,
} from './sandbox-harness';
import { registerSandboxChildExtension } from './sandbox-child-registration';
import {
  clearSandboxSnapshotProvider,
  deleteSandboxSnapshotFile,
  getRegisteredSandboxSnapshotProvider,
  onSandboxSnapshot,
  resolveSandboxSnapshotForParent,
  setSandboxSnapshotProvider,
  writeSandboxSnapshotFile,
} from './sandbox-provider';
import type { SandboxSnapshotProvider } from './sandbox-provider';

export interface SandboxToolDetails {
  readonly usable: boolean;
  readonly sandboxName?: string;
  readonly reason?: string;
  readonly exitCode?: number | null;
  readonly stdout?: string;
  readonly stderr?: string;
  readonly timedOut?: boolean;
  readonly hostPath?: string;
  readonly duration?: number;
  readonly maxDuration?: number;
  readonly fps?: number;
  readonly frames?: number;
  readonly error?: string;
}

export interface SandboxExtensionOptions {
  readonly readSnapshot?: SandboxSnapshotProvider;
  readonly runHarness?: SandboxHarnessRunner;
  readonly childExtensionPath?: string;
  readonly childSession?: boolean;
}

interface SandboxActionContext {
  readonly sandboxName: string;
  readonly harnessPath: string;
  readonly environment: SandboxEnvironment;
  readonly outboxHostDir: string;
}

const BUTTON_SCHEMA = Type.Union(
  [Type.Literal('left'), Type.Literal('right'), Type.Literal('middle')] as [
    TLiteral<'left'>,
    TLiteral<'right'>,
    TLiteral<'middle'>,
  ],
  { description: 'Pointer button; defaults to left' },
);

const DIRECTION_SCHEMA = Type.Union(
  [Type.Literal('up'), Type.Literal('down'), Type.Literal('left'), Type.Literal('right')] as [
    TLiteral<'up'>,
    TLiteral<'down'>,
    TLiteral<'left'>,
    TLiteral<'right'>,
  ],
  { description: 'Wheel direction' },
);

const STATUS_PARAMETERS = Type.Object({});
const RUN_PARAMETERS = Type.Object({
  argv: Type.Array(Type.String(), {
    description: `Command and arguments to run inside the Sandbox; use container paths (${SANDBOX_CONTAINER_REPO_MOUNT} for the Repo Mount, ${SANDBOX_CONTAINER_OUTBOX} for the Outbox)`,
  }),
});
const LAUNCH_PARAMETERS = Type.Object({
  app: Type.String({ description: 'GUI application command to launch inside the Nested Desktop' }),
  args: Type.Optional(Type.Array(Type.String(), { description: 'Arguments for the application' })),
});
const SCREENSHOT_PARAMETERS = Type.Object({
  filename: Type.Optional(
    Type.String({
      description: 'Optional plain PNG file name inside the Sandbox Outbox; no directories',
    }),
  ),
});
const RECORD_START_PARAMETERS = Type.Object({
  filename: Type.Optional(
    Type.String({
      description:
        'Optional plain .webm file name inside the Sandbox Outbox; no directories; defaults to record-<N>.webm',
    }),
  ),
  duration: Type.Optional(
    Type.Number({
      description: 'Auto-stop ceiling in whole seconds from 1 to 30; defaults to 30',
    }),
  ),
  fps: Type.Optional(
    Type.Number({ description: 'Capture frame rate from 2 to 15; defaults to 10' }),
  ),
});
const RECORD_STOP_PARAMETERS = Type.Object({});
const WINDOWS_PARAMETERS = Type.Object({});
const A11Y_PARAMETERS = Type.Object({
  window: Type.Optional(
    Type.String({
      description:
        'Optional case-insensitive substring matching the application name or window title',
    }),
  ),
  maxChars: Type.Optional(
    Type.Number({
      description: `Maximum characters of returned text, clamped to 500-30000; defaults to 12000`,
    }),
  ),
});
const CLICK_PARAMETERS = Type.Object({
  x: Type.Number({ description: 'Nested Desktop pixel x coordinate' }),
  y: Type.Number({ description: 'Nested Desktop pixel y coordinate' }),
  button: Type.Optional(BUTTON_SCHEMA),
});
const DRAG_PARAMETERS = Type.Object({
  x1: Type.Number({ description: 'Nested Desktop start pixel x coordinate' }),
  y1: Type.Number({ description: 'Nested Desktop start pixel y coordinate' }),
  x2: Type.Number({ description: 'Nested Desktop end pixel x coordinate' }),
  y2: Type.Number({ description: 'Nested Desktop end pixel y coordinate' }),
  button: Type.Optional(BUTTON_SCHEMA),
});
const SCROLL_PARAMETERS = Type.Object({
  x: Type.Number({ description: 'Nested Desktop pixel x coordinate' }),
  y: Type.Number({ description: 'Nested Desktop pixel y coordinate' }),
  direction: DIRECTION_SCHEMA,
  steps: Type.Optional(Type.Number({ description: 'Positive wheel notch count; defaults to 1' })),
});
const TYPE_PARAMETERS = Type.Object({
  text: Type.String({ description: 'Printable ASCII text to type into the focused window' }),
});
const KEY_PARAMETERS = Type.Object({
  combo: Type.String({ description: 'Key combo such as ctrl+s, shift+Tab, or Return' }),
});

function failClosedResult(status: SandboxToolStatus): AgentToolResult<SandboxToolDetails> {
  return {
    content: [{ type: 'text', text: renderSandboxStatus(status) }],
    details: {
      usable: false,
      ...(status.reason !== null ? { reason: status.reason } : {}),
      ...(status.sandboxName !== null ? { sandboxName: status.sandboxName } : {}),
    },
    isError: true,
  };
}

function invalidArgsResult(
  action: SandboxActionToolName,
  error: string,
): AgentToolResult<SandboxToolDetails> {
  return {
    content: [{ type: 'text', text: `${action} was not run: ${error}` }],
    details: { usable: true, error },
    isError: true,
  };
}

function harnessResultText(
  action: SandboxActionToolName,
  sandboxName: string,
  result: SandboxHarnessResult,
  timeoutMs: number,
): string {
  const lines = [
    `action: ${action}`,
    `sandbox: ${sandboxName}`,
    `exit code: ${result.exitCode === null ? 'none' : String(result.exitCode)}`,
  ];
  if (result.timedOut) {
    lines.push(`error: timed out after ${String(timeoutMs)}ms`);
  }
  if (result.spawnError !== undefined) {
    lines.push(`error: ${result.spawnError}`);
  }
  if (result.stdout.length > 0) {
    lines.push('stdout:', result.stdout.replace(/\s+$/u, ''));
  }
  if (result.stderr.length > 0) {
    lines.push('stderr:', result.stderr.replace(/\s+$/u, ''));
  }
  return lines.join('\n');
}

function harnessActionResult(
  action: SandboxActionToolName,
  sandboxName: string,
  result: SandboxHarnessResult,
  timeoutMs: number,
): AgentToolResult<SandboxToolDetails> {
  const error =
    result.ok || result.timedOut || result.spawnError !== undefined || result.exitCode !== 0
      ? undefined
      : `exit code ${String(result.exitCode)}`;
  return {
    content: [{ type: 'text', text: harnessResultText(action, sandboxName, result, timeoutMs) }],
    details: {
      usable: true,
      sandboxName,
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
      ...(result.timedOut ? { timedOut: true } : {}),
      ...(result.ok ? {} : { error: error ?? 'Harness operation failed' }),
    },
    ...(result.ok ? {} : { isError: true }),
  };
}

async function invokeHarness(
  runHarness: SandboxHarnessRunner,
  request: SandboxHarnessRequest,
): Promise<SandboxHarnessResult> {
  try {
    return await runHarness(request);
  } catch (error) {
    return {
      ok: false,
      exitCode: null,
      stdout: '',
      stderr: '',
      timedOut: false,
      spawnError: sanitizeHarnessErrorText(
        error instanceof Error ? error.message : String(error),
        request.harnessPath,
      ),
    };
  }
}

function realPathOrValue(value: string): string | null {
  try {
    return realpathSync(value);
  } catch {
    return null;
  }
}

function canonicalFilePath(value: string): string {
  try {
    return realpathSync(value);
  } catch {
    try {
      return join(realpathSync(dirname(value)), basename(value));
    } catch {
      return value;
    }
  }
}

function canonicalContainment(outboxHostDir: string, hostPath: string): boolean | null {
  const canonicalOutbox = realPathOrValue(outboxHostDir);
  if (canonicalOutbox === null) {
    return null;
  }
  const canonicalTarget = realPathOrValue(hostPath);
  if (canonicalTarget !== null) {
    return sandboxOutboxContains(canonicalOutbox, canonicalTarget);
  }
  const canonicalParent = realPathOrValue(dirname(hostPath));
  if (canonicalParent !== null) {
    return sandboxOutboxContains(canonicalOutbox, join(canonicalParent, basename(hostPath)));
  }
  return null;
}

function fileStaysInOutbox(outboxHostDir: string, hostPath: string): boolean {
  const canonical = canonicalContainment(outboxHostDir, hostPath);
  return canonical ?? sandboxOutboxContains(outboxHostDir, hostPath);
}

function sameHostPath(left: string, right: string): boolean {
  return left === right || canonicalFilePath(left) === canonicalFilePath(right);
}

function actionContextFor(
  snapshot: WorkerSandboxSnapshot,
  status: SandboxToolStatus,
): SandboxActionContext | null {
  if (
    !status.usable ||
    snapshot.harnessPath === null ||
    snapshot.attachedName === null ||
    status.sandboxName === null ||
    status.outboxHostDir === null
  ) {
    return null;
  }
  return {
    sandboxName: status.sandboxName,
    harnessPath: snapshot.harnessPath,
    environment: snapshot.environment,
    outboxHostDir: status.outboxHostDir,
  };
}

interface RecordStartPayload {
  readonly sandbox: string;
  readonly hostPath: string;
  readonly maxDuration: number;
  readonly fps: number;
}

interface RecordStopPayload {
  readonly sandbox: string;
  readonly hostPath: string;
  readonly duration: number;
  readonly fps: number;
  readonly frames: number;
}

function parseLastJsonObject(stdout: string): Record<string, unknown> | null {
  const lines = stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const last = lines[lines.length - 1];
  if (last === undefined) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(last);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  return parsed as Record<string, unknown>;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function recordCommonFields(
  record: Record<string, unknown>,
): { readonly sandbox: string; readonly hostPath: string; readonly fps: number } | null {
  const sandbox = record['sandbox'];
  const hostPath = record['hostPath'];
  const fps = record['fps'];
  if (
    typeof sandbox !== 'string' ||
    sandbox.length === 0 ||
    typeof hostPath !== 'string' ||
    !hostPath.startsWith('/') ||
    !isPositiveInteger(fps)
  ) {
    return null;
  }
  return { sandbox, hostPath, fps };
}

function parseRecordStartPayload(stdout: string): RecordStartPayload | null {
  const record = parseLastJsonObject(stdout);
  if (record === null) {
    return null;
  }
  const common = recordCommonFields(record);
  const maxDuration = record['maxDuration'];
  if (common === null || !isPositiveInteger(maxDuration)) {
    return null;
  }
  return { ...common, maxDuration };
}

function parseRecordStopPayload(stdout: string): RecordStopPayload | null {
  const record = parseLastJsonObject(stdout);
  if (record === null) {
    return null;
  }
  const common = recordCommonFields(record);
  const duration = record['duration'];
  const frames = record['frames'];
  if (
    common === null ||
    typeof duration !== 'number' ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    !isPositiveInteger(frames)
  ) {
    return null;
  }
  return { ...common, duration, frames };
}

function recordUnexpectedResult(
  action: 'sandbox_record_start' | 'sandbox_record_stop',
  context: SandboxActionContext,
  stdout: string,
): AgentToolResult<SandboxToolDetails> {
  const detail = stdout.trim() || 'empty output';
  return {
    content: [
      {
        type: 'text',
        text: `${action} returned an unexpected Harness result: ${detail}`,
      },
    ],
    details: {
      usable: true,
      sandboxName: context.sandboxName,
      error: `${action} returned an unexpected Harness result.`,
    },
    isError: true,
  };
}

function recordOutboxResult(
  action: 'sandbox_record_start' | 'sandbox_record_stop',
  context: SandboxActionContext,
  hostPath: string,
): AgentToolResult<SandboxToolDetails> {
  const verb = action === 'sandbox_record_start' ? 'write' : 'resolve';
  return {
    content: [
      {
        type: 'text',
        text: `${action} did not ${verb} inside the Sandbox Outbox: ${hostPath}`,
      },
    ],
    details: {
      usable: true,
      sandboxName: context.sandboxName,
      error: `Recording did not ${verb} inside the Sandbox Outbox.`,
    },
    isError: true,
  };
}

function recordStartResult(
  context: SandboxActionContext,
  payload: RecordStartPayload,
): AgentToolResult<SandboxToolDetails> {
  return {
    content: [
      {
        type: 'text',
        text: [
          'action: sandbox_record_start',
          `sandbox: ${context.sandboxName}`,
          `host path: ${payload.hostPath}`,
          `duration ceiling: ${String(payload.maxDuration)}s`,
          `fps: ${String(payload.fps)}`,
        ].join('\n'),
      },
    ],
    details: {
      usable: true,
      sandboxName: context.sandboxName,
      hostPath: payload.hostPath,
      maxDuration: payload.maxDuration,
      fps: payload.fps,
    },
  };
}

function recordStopResult(
  context: SandboxActionContext,
  payload: RecordStopPayload,
): AgentToolResult<SandboxToolDetails> {
  return {
    content: [
      {
        type: 'text',
        text: [
          'action: sandbox_record_stop',
          `sandbox: ${context.sandboxName}`,
          `host path: ${payload.hostPath}`,
          `duration: ${String(payload.duration)}s`,
          `fps: ${String(payload.fps)}`,
          `frames: ${String(payload.frames)}`,
        ].join('\n'),
      },
    ],
    details: {
      usable: true,
      sandboxName: context.sandboxName,
      hostPath: payload.hostPath,
      duration: payload.duration,
      fps: payload.fps,
      frames: payload.frames,
    },
  };
}

type SandboxActionSuccess<T extends SandboxArgsResult> = Extract<T, { readonly ok: true }>;

interface SandboxActionSuccessOutcome<T extends SandboxArgsResult> {
  readonly failed: false;
  readonly context: SandboxActionContext;
  readonly validated: SandboxActionSuccess<T>;
  readonly result: SandboxHarnessResult;
}

type SandboxActionOutcome<T extends SandboxArgsResult> =
  | SandboxActionSuccessOutcome<T>
  | { readonly failed: true; readonly result: AgentToolResult<SandboxToolDetails> };

async function runSandboxAction<T extends SandboxArgsResult>(
  readSnapshot: SandboxSnapshotProvider,
  runHarness: SandboxHarnessRunner,
  name: SandboxActionToolName,
  build: (context: SandboxActionContext) => T,
): Promise<SandboxActionOutcome<T>> {
  const snapshot = readSnapshot();
  const status = sandboxStatusFromSnapshot(snapshot);
  const context = actionContextFor(snapshot, status);
  if (context === null) {
    return { failed: true, result: failClosedResult(status) };
  }
  const validated = build(context);
  if (!validated.ok) {
    return { failed: true, result: invalidArgsResult(name, validated.error) };
  }
  const result = await invokeHarness(runHarness, {
    harnessPath: context.harnessPath,
    args: validated.args,
    environment: context.environment,
    timeoutMs: validated.timeoutMs,
  });
  if (!result.ok) {
    return {
      failed: true,
      result: harnessActionResult(name, context.sandboxName, result, validated.timeoutMs),
    };
  }
  return {
    failed: false,
    context,
    validated: validated as SandboxActionSuccess<T>,
    result,
  };
}

function actionToolDefinition<TParams extends TSchema, T extends SandboxArgsResult>(
  readSnapshot: SandboxSnapshotProvider,
  runHarness: SandboxHarnessRunner,
  config: {
    readonly name: SandboxActionToolName;
    readonly label: string;
    readonly description: string;
    readonly promptSnippet: string;
    readonly parameters: TParams;
  },
  build: (context: SandboxActionContext, params: Static<TParams>) => T,
  finish: (outcome: SandboxActionSuccessOutcome<T>) => AgentToolResult<SandboxToolDetails>,
): ToolDefinition<TParams, SandboxToolDetails> {
  return {
    name: config.name,
    label: config.label,
    description: config.description,
    promptSnippet: config.promptSnippet,
    executionMode: 'sequential',
    parameters: config.parameters,
    async execute(_toolCallId, params) {
      const outcome = await runSandboxAction(readSnapshot, runHarness, config.name, (context) =>
        build(context, params),
      );
      return outcome.failed ? outcome.result : finish(outcome);
    },
  };
}

export function createSandboxTools(
  readSnapshot: SandboxSnapshotProvider,
  runHarness: SandboxHarnessRunner,
): readonly ToolDefinition[] {
  const actionTool = <TParams extends TSchema>(config: {
    readonly name: SandboxActionToolName;
    readonly label: string;
    readonly description: string;
    readonly promptSnippet: string;
    readonly parameters: TParams;
    readonly build: (context: SandboxActionContext, params: Static<TParams>) => SandboxArgsResult;
  }): ToolDefinition<TParams, SandboxToolDetails> =>
    actionToolDefinition(readSnapshot, runHarness, config, config.build, (outcome) =>
      harnessActionResult(
        config.name,
        outcome.context.sandboxName,
        outcome.result,
        outcome.validated.timeoutMs,
      ),
    );

  const statusTool: ToolDefinition<typeof STATUS_PARAMETERS, SandboxToolDetails> = {
    name: SANDBOX_STATUS_TOOL_NAME,
    label: 'Sandbox status',
    description:
      "Report whether this Session's Sandbox is usable. Call before live testing. Read-only; reports usable: yes|no, and when usable the Sandbox Name, state Live, Repo Mount /work, Outbox /out, and the Outbox host directory.",
    promptSnippet: 'Report whether this Session has a usable Sandbox',
    executionMode: 'sequential',
    parameters: STATUS_PARAMETERS,
    execute() {
      const snapshot = readSnapshot();
      const status = sandboxStatusFromSnapshot(snapshot);
      return Promise.resolve({
        content: [{ type: 'text', text: renderSandboxStatus(status) }],
        details: {
          usable: status.usable,
          ...(status.reason !== null ? { reason: status.reason } : {}),
          ...(status.sandboxName !== null ? { sandboxName: status.sandboxName } : {}),
        },
      });
    },
  };

  const screenshotTool = actionToolDefinition(
    readSnapshot,
    runHarness,
    {
      name: 'sandbox_screenshot',
      label: 'Sandbox screenshot',
      description:
        "Capture the Nested Desktop of this Session's Sandbox as a PNG inside its Outbox. Optional filename must be a plain file name without directories; returns the host PNG path for present_artifact.",
      promptSnippet: 'Capture this Session Sandbox Nested Desktop to its Outbox',
      parameters: SCREENSHOT_PARAMETERS,
    },
    (context, params) =>
      sandboxScreenshotHarnessArgs(context.sandboxName, context.outboxHostDir, params),
    (outcome) => {
      const { context, validated, result } = outcome;
      const hostPath = result.stdout.trim();
      const insideOutbox = fileStaysInOutbox(context.outboxHostDir, hostPath);
      const expected =
        validated.hostPath !== null
          ? sameHostPath(hostPath, validated.hostPath) && insideOutbox
          : hostPath.endsWith('.png') && insideOutbox;
      if (!expected) {
        return {
          content: [
            {
              type: 'text',
              text: `sandbox_screenshot did not write inside the Sandbox Outbox: ${hostPath}`,
            },
          ],
          details: {
            usable: true,
            sandboxName: context.sandboxName,
            error: 'Screenshot did not write inside the Sandbox Outbox.',
          },
          isError: true,
        };
      }
      return {
        content: [
          {
            type: 'text',
            text: `action: sandbox_screenshot\nsandbox: ${context.sandboxName}\nhost path: ${hostPath}`,
          },
        ],
        details: { usable: true, sandboxName: context.sandboxName, hostPath },
      };
    },
  );

  const recordStartTool = actionToolDefinition(
    readSnapshot,
    runHarness,
    {
      name: 'sandbox_record_start',
      label: 'Sandbox record start',
      description:
        "Call sandbox_record_start to start recording a silent VP9 WebM of the Nested Desktop into this Session's Sandbox Outbox and return once capture has begun. Optional filename is a plain .webm name without directories (default record-<N>.webm); duration is the 1-30 second auto-stop ceiling (default 30); fps is 2-15 (default 10). Use sandbox_screenshot only for single-frame checks; to prove multi-step GUI behaviour, prefer one recording over many screenshots: call sandbox_record_start, drive the desktop with sandbox_launch, sandbox_click, sandbox_type, and sandbox_key while capture runs, call sandbox_record_stop, and publish the returned host path immediately with present_artifact.",
      promptSnippet: 'Start a silent recording of the Session Sandbox Nested Desktop',
      parameters: RECORD_START_PARAMETERS,
    },
    (context, params) =>
      sandboxRecordStartHarnessArgs(context.sandboxName, context.outboxHostDir, params),
    (outcome) => {
      const { context, validated, result } = outcome;
      const payload = parseRecordStartPayload(result.stdout);
      if (payload === null) {
        return recordUnexpectedResult('sandbox_record_start', context, result.stdout);
      }
      if (
        payload.sandbox !== context.sandboxName ||
        payload.maxDuration !== validated.maxDuration ||
        payload.fps !== validated.fps
      ) {
        return recordUnexpectedResult('sandbox_record_start', context, result.stdout);
      }
      const insideOutbox = fileStaysInOutbox(context.outboxHostDir, payload.hostPath);
      const expected =
        payload.hostPath.toLowerCase().endsWith('.webm') &&
        insideOutbox &&
        (validated.hostPath === null || sameHostPath(payload.hostPath, validated.hostPath));
      if (!expected) {
        return recordOutboxResult('sandbox_record_start', context, payload.hostPath);
      }
      return recordStartResult(context, payload);
    },
  );

  const recordStopTool = actionToolDefinition(
    readSnapshot,
    runHarness,
    {
      name: 'sandbox_record_stop',
      label: 'Sandbox record stop',
      description:
        "Call sandbox_record_stop to finalise the active silent Nested Desktop recording in this Session's Sandbox, wait for the VP9 WebM encoder, and return the clip's host path along with its actual duration, fps, and frame count. A recording that already auto-stopped at its ceiling still returns the finished clip's host path; errors when no recording is in progress. Use sandbox_screenshot only for single-frame checks; for multi-step GUI proof, call sandbox_record_start, drive the desktop with the launch and input tools while capture runs, then call sandbox_record_stop and publish the returned host path immediately with present_artifact.",
      promptSnippet: 'Stop the active Session Sandbox recording and return its host path',
      parameters: RECORD_STOP_PARAMETERS,
    },
    (context) => sandboxRecordStopHarnessArgs(context.sandboxName),
    (outcome) => {
      const { context, result } = outcome;
      const payload = parseRecordStopPayload(result.stdout);
      if (payload === null) {
        return recordUnexpectedResult('sandbox_record_stop', context, result.stdout);
      }
      if (payload.sandbox !== context.sandboxName) {
        return recordUnexpectedResult('sandbox_record_stop', context, result.stdout);
      }
      const expected =
        payload.hostPath.toLowerCase().endsWith('.webm') &&
        fileStaysInOutbox(context.outboxHostDir, payload.hostPath);
      if (!expected) {
        return recordOutboxResult('sandbox_record_stop', context, payload.hostPath);
      }
      return recordStopResult(context, payload);
    },
  );

  const windows = sandboxWindowsHarnessArgs;
  const a11yTool = actionToolDefinition(
    readSnapshot,
    runHarness,
    {
      name: 'sandbox_a11y',
      label: 'Sandbox accessibility text',
      description:
        "Read the Nested Desktop UI state of this Session's Sandbox as text from the AT-SPI accessibility tree: one line per window and node with role, name, text, and bounds. Read-only; prefer it before reading a screenshot when asserting UI state. Optional window filters by application name or window title substring; maxChars caps the returned text (500-30000, default 12000). Empty output means no accessible window is exposed (Electron apps need --force-renderer-accessibility).",
      promptSnippet: 'Read Nested Desktop UI state as accessible text',
      parameters: A11Y_PARAMETERS,
    },
    (context, params) => sandboxA11yHarnessArgs(context.sandboxName, params),
    (outcome) => {
      const { context, validated, result } = outcome;
      const maxChars = validated.maxChars;
      let payload: unknown;
      try {
        payload = JSON.parse(result.stdout);
      } catch {
        payload = null;
      }
      const rendered = renderSandboxA11y(payload, {
        sandboxName: context.sandboxName,
        maxChars,
      });
      if (rendered === null) {
        return {
          content: [
            {
              type: 'text',
              text: `action: sandbox_a11y\nsandbox: ${context.sandboxName}\nunexpected a11y output: ${result.stdout.trim()}`,
            },
          ],
          details: {
            usable: true,
            sandboxName: context.sandboxName,
            stdout: result.stdout,
            error: 'a11y helper returned an unexpected payload.',
          },
          isError: true,
        };
      }
      return {
        content: [{ type: 'text', text: rendered.text }],
        details: {
          usable: true,
          sandboxName: context.sandboxName,
          stdout: result.stdout,
        },
      };
    },
  );
  return [
    statusTool,
    actionTool({
      name: 'sandbox_run',
      label: 'Sandbox run',
      description:
        "Run a non-GUI command inside this Session's Sandbox as uid 1000 with workdir /work when mounted; command paths use /work and /out. Returns exit code, stdout, and stderr. Normal bash stays host-side.",
      promptSnippet: 'Run a non-GUI command inside the Session Sandbox',
      parameters: RUN_PARAMETERS,
      build: (context, params) => sandboxRunHarnessArgs(context.sandboxName, params),
    }),
    actionTool({
      name: 'sandbox_launch',
      label: 'Sandbox launch',
      description:
        "Launch a GUI application detached in this Session's Sandbox Nested Desktop and wait boundedly for its window. Returns the Harness JSON with pid, window rect, and log path.",
      promptSnippet: 'Launch a GUI app in the Session Sandbox',
      parameters: LAUNCH_PARAMETERS,
      build: (context, params) => sandboxLaunchHarnessArgs(context.sandboxName, params),
    }),
    screenshotTool,
    recordStartTool,
    recordStopTool,
    actionTool({
      name: 'sandbox_windows',
      label: 'Sandbox windows',
      description:
        "List the Nested Desktop windows of this Session's Sandbox as JSON (title, app_id, rect, pid).",
      promptSnippet: 'List windows in the Session Sandbox',
      parameters: WINDOWS_PARAMETERS,
      build: (context) => windows(context.sandboxName),
    }),
    a11yTool,
    actionTool({
      name: 'sandbox_click',
      label: 'Sandbox click',
      description:
        "Click at Nested Desktop pixel coordinates in this Session's Sandbox; optional button left (default), right, or middle.",
      promptSnippet: 'Click inside the Session Sandbox',
      parameters: CLICK_PARAMETERS,
      build: (context, params) => sandboxClickHarnessArgs('click', context.sandboxName, params),
    }),
    actionTool({
      name: 'sandbox_doubleclick',
      label: 'Sandbox doubleclick',
      description:
        "Double-click at Nested Desktop pixel coordinates in this Session's Sandbox; optional button left (default), right, or middle.",
      promptSnippet: 'Double-click inside the Session Sandbox',
      parameters: CLICK_PARAMETERS,
      build: (context, params) =>
        sandboxClickHarnessArgs('doubleclick', context.sandboxName, params),
    }),
    actionTool({
      name: 'sandbox_drag',
      label: 'Sandbox drag',
      description:
        "Press at a Nested Desktop pixel, drag to another pixel, and release inside this Session's Sandbox; optional button left (default), right, or middle.",
      promptSnippet: 'Drag inside the Session Sandbox',
      parameters: DRAG_PARAMETERS,
      build: (context, params) => sandboxDragHarnessArgs(context.sandboxName, params),
    }),
    actionTool({
      name: 'sandbox_scroll',
      label: 'Sandbox scroll',
      description:
        "Scroll the wheel at Nested Desktop pixel coordinates inside this Session's Sandbox by optional positive steps (default 1).",
      promptSnippet: 'Scroll inside the Session Sandbox',
      parameters: SCROLL_PARAMETERS,
      build: (context, params) => sandboxScrollHarnessArgs(context.sandboxName, params),
    }),
    actionTool({
      name: 'sandbox_type',
      label: 'Sandbox type',
      description:
        "Type printable ASCII text into the focused window of this Session's Sandbox. Send newlines with sandbox_key Return.",
      promptSnippet: 'Type text into the Session Sandbox',
      parameters: TYPE_PARAMETERS,
      build: (context, params) => sandboxTypeHarnessArgs(context.sandboxName, params),
    }),
    actionTool({
      name: 'sandbox_key',
      label: 'Sandbox key',
      description:
        "Send a key combo (for example ctrl+s, shift+Tab, or Return) to the focused window of this Session's Sandbox.",
      promptSnippet: 'Send a key combo in the Session Sandbox',
      parameters: KEY_PARAMETERS,
      build: (context, params) => sandboxKeyHarnessArgs(context.sandboxName, params),
    }),
  ] as unknown as readonly ToolDefinition[];
}

interface SessionManagerSource {
  getSessionFile?: () => string | undefined;
  getHeader?: () => { readonly parentSession?: string } | null;
  getSessionId?: () => string;
}

function sessionManagerOf(ctx: unknown): SessionManagerSource | null {
  if (typeof ctx !== 'object' || ctx === null || !('sessionManager' in ctx)) {
    return null;
  }
  const manager = (ctx as { readonly sessionManager?: unknown }).sessionManager;
  return typeof manager === 'object' && manager !== null ? manager : null;
}

export function createSandboxExtension(options: SandboxExtensionOptions): ExtensionFactory {
  const runHarness = options.runHarness ?? createSandboxHarnessRunner();
  const childSession = options.childSession === true;
  const publishProvider = !childSession;
  let parentSessionFile: string | undefined;
  const readSnapshot: SandboxSnapshotProvider =
    options.readSnapshot ??
    (() => {
      const provider = getRegisteredSandboxSnapshotProvider();
      if (provider !== null) {
        return provider();
      }
      return resolveSandboxSnapshotForParent(parentSessionFile);
    });
  return function sandboxExtension(pi: ExtensionAPI): void {
    if (publishProvider) {
      setSandboxSnapshotProvider(readSnapshot);
    }
    for (const tool of createSandboxTools(readSnapshot, runHarness)) {
      pi.registerTool(tool);
    }
    pi.on('before_agent_start', (event) => {
      event.systemPromptOptions.sections[SANDBOX_PROMPT_SECTION_NAME] = SANDBOX_PROMPT_SECTION;
    });
    let registration: { dispose(): void } | null = null;
    let publishedSessionFile: string | undefined;
    let unsubscribeSnapshot: (() => void) | null = null;
    pi.on('session_start', async (_event, ctx) => {
      const manager = sessionManagerOf(ctx);
      if (childSession) {
        parentSessionFile = manager?.getHeader?.()?.parentSession ?? undefined;
        return;
      }
      const sessionFile = manager?.getSessionFile?.();
      if (sessionFile !== undefined && sessionFile.length > 0) {
        publishedSessionFile = sessionFile;
        writeSandboxSnapshotFile(sessionFile, readSnapshot());
        unsubscribeSnapshot = onSandboxSnapshot((snapshot) => {
          writeSandboxSnapshotFile(sessionFile, snapshot);
        });
      }
      if (options.childExtensionPath === undefined) {
        return;
      }
      registration?.dispose();
      registration = await registerSandboxChildExtension(
        manager?.getSessionId?.() ?? '',
        options.childExtensionPath,
      );
    });
    pi.on('session_shutdown', () => {
      registration?.dispose();
      registration = null;
      unsubscribeSnapshot?.();
      unsubscribeSnapshot = null;
      if (publishedSessionFile !== undefined) {
        deleteSandboxSnapshotFile(publishedSessionFile);
        publishedSessionFile = undefined;
      }
      if (publishProvider) {
        clearSandboxSnapshotProvider(readSnapshot);
      }
    });
  };
}
