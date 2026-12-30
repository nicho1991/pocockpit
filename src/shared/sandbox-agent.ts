import { SANDBOX_NAME_PATTERN } from './attachment-store';
import { isRecord } from './record';
import {
  SANDBOX_DERIVED_STATES,
  SANDBOX_HARNESS_UNAVAILABLE_REASON,
  SANDBOX_START_FAILED_ERROR,
  sandboxRowForSession,
} from './sandbox';
import type { SandboxDerivedState, SandboxEnvironment, SandboxSnapshot } from './sandbox';

export const SANDBOX_PROMPT_SECTION_NAME = 'sandbox';
export const SANDBOX_PROMPT_SECTION = [
  'Sandbox access is provided by Pocockpit tools. Call sandbox_status before live testing.',
  "Only use the sandbox_* tools when it reports usable, and only for this Session's Sandbox.",
  'If it reports not usable, do not do live testing and ask the user to provide a Sandbox;',
  'never try to create, start, stop, terminate, or share a Sandbox yourself, and never touch',
  "another Session's Sandbox.",
  'Before reading a screenshot, call sandbox_a11y to read the Nested Desktop UI state as',
  'text (roles, names, text, and bounds) and prefer asserting on that text; screenshots stay',
  'for what text cannot show (layout, rendering, canvas or custom-painted UI).',
  'Use sandbox_screenshot for single-frame checks. When proving multi-step GUI behaviour,',
  'prefer one recording over many screenshots: call sandbox_record_start, drive the Nested',
  'Desktop with the normal launch and input tools, call sandbox_record_stop, and publish the',
  'returned host path immediately with present_artifact.',
].join('\n');
export const SANDBOX_PROMPT_TEXT = `<${SANDBOX_PROMPT_SECTION_NAME}>\n${SANDBOX_PROMPT_SECTION}\n</${SANDBOX_PROMPT_SECTION_NAME}>`;

export const SANDBOX_STATUS_TOOL_NAME = 'sandbox_status';
export const SANDBOX_ACTION_TOOL_NAMES = [
  'sandbox_run',
  'sandbox_launch',
  'sandbox_screenshot',
  'sandbox_record_start',
  'sandbox_record_stop',
  'sandbox_windows',
  'sandbox_a11y',
  'sandbox_click',
  'sandbox_doubleclick',
  'sandbox_drag',
  'sandbox_scroll',
  'sandbox_type',
  'sandbox_key',
] as const;
export type SandboxActionToolName = (typeof SANDBOX_ACTION_TOOL_NAMES)[number];
export const SANDBOX_TOOL_NAMES = [SANDBOX_STATUS_TOOL_NAME, ...SANDBOX_ACTION_TOOL_NAMES] as const;

export const SANDBOX_CONTAINER_REPO_MOUNT = '/work';
export const SANDBOX_CONTAINER_OUTBOX = '/out';
export const SANDBOX_DEFAULT_OUTBOX_CACHE_DIR = '.cache/kde-sandbox';

export const SANDBOX_HARNESS_TIMEOUTS_MS = {
  run: 120_000,
  launch: 30_000,
  screenshot: 30_000,
  recordStart: 30_000,
  recordStop: 45_000,
  windows: 20_000,
  a11y: 25_000,
  pointer: 20_000,
  keyboard: 20_000,
} as const;

export const SANDBOX_NO_ATTACHMENT_REASON = 'no sandbox attached';
export const SANDBOX_HARNESS_UNAVAILABLE_PREFIX = 'harness unavailable: ';

export function isSandboxDerivedState(value: unknown): value is SandboxDerivedState {
  return SANDBOX_DERIVED_STATES.some((state) => state === value);
}

export interface WorkerSandboxSnapshot {
  readonly attachedName: string | null;
  readonly state: SandboxDerivedState | null;
  readonly startError: string | null;
  readonly outboxHostDir: string | null;
  readonly harnessPath: string | null;
  readonly harnessReason: string | null;
  readonly environment: SandboxEnvironment;
}

export const EMPTY_WORKER_SANDBOX_SNAPSHOT: WorkerSandboxSnapshot = {
  attachedName: null,
  state: null,
  startError: null,
  outboxHostDir: null,
  harnessPath: null,
  harnessReason: null,
  environment: { XDG_RUNTIME_DIR: '/tmp', HOME: '' },
};

export interface SandboxHarnessAccess {
  readonly path: string | null;
  readonly environment: SandboxEnvironment;
}

export function defaultSandboxOutboxHostDir(environment: SandboxEnvironment, name: string): string {
  const home = environment.HOME.replace(/\/+$/u, '');
  return `${home}/${SANDBOX_DEFAULT_OUTBOX_CACHE_DIR}/${name}/out`;
}

export function workerSandboxSnapshotFor(
  snapshot: SandboxSnapshot,
  sessionId: string,
  access: SandboxHarnessAccess,
): WorkerSandboxSnapshot {
  const row = sandboxRowForSession(snapshot, sessionId);
  const harnessPath = access.path;
  const inventoryReason = snapshot.inventory.available ? null : snapshot.inventory.reason;
  const harnessReason =
    harnessPath === null || !snapshot.harnessAvailable
      ? SANDBOX_HARNESS_UNAVAILABLE_REASON
      : inventoryReason;
  if (row === null) {
    return {
      attachedName: null,
      state: null,
      startError: null,
      outboxHostDir: null,
      harnessPath,
      harnessReason: harnessReason ?? null,
      environment: access.environment,
    };
  }
  return {
    attachedName: row.name,
    state: row.state,
    startError: row.state === 'failed' ? (row.error ?? SANDBOX_START_FAILED_ERROR) : null,
    outboxHostDir: row.outbox ?? defaultSandboxOutboxHostDir(access.environment, row.name),
    harnessPath,
    harnessReason: harnessReason ?? null,
    environment: access.environment,
  };
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function absolutePath(value: unknown): string | null {
  return typeof value === 'string' && value.startsWith('/') && !value.includes('\u0000')
    ? value
    : null;
}

function parseEnvironment(value: unknown): SandboxEnvironment | null {
  if (!isRecord(value)) {
    return null;
  }
  const runtime = nonEmptyString(value['XDG_RUNTIME_DIR']);
  const home = typeof value['HOME'] === 'string' ? value['HOME'] : null;
  if (runtime === null || home === null) {
    return null;
  }
  return { XDG_RUNTIME_DIR: runtime, HOME: home };
}

export function parseWorkerSandboxSnapshot(value: unknown): WorkerSandboxSnapshot | null {
  if (!isRecord(value)) {
    return null;
  }
  const environment = parseEnvironment(value['environment']);
  if (environment === null) {
    return null;
  }
  const rawName = value['attachedName'];
  let attachedName: string | null;
  if (rawName === null) {
    attachedName = null;
  } else if (typeof rawName === 'string' && SANDBOX_NAME_PATTERN.test(rawName)) {
    attachedName = rawName;
  } else {
    return null;
  }
  const rawState = value['state'];
  let state: SandboxDerivedState | null = null;
  if (attachedName === null) {
    if (rawState !== null) {
      return null;
    }
  } else if (isSandboxDerivedState(rawState)) {
    state = rawState;
  } else {
    return null;
  }
  const rawStartError = value['startError'];
  let startError: string | null;
  if (rawStartError === null) {
    startError = null;
  } else if (state === 'failed' && typeof rawStartError === 'string' && rawStartError.length > 0) {
    startError = rawStartError;
  } else {
    return null;
  }
  const rawOutbox = value['outboxHostDir'];
  let outboxHostDir: string | null;
  if (rawOutbox === null) {
    outboxHostDir = null;
  } else {
    outboxHostDir = absolutePath(rawOutbox);
    if (outboxHostDir === null) {
      return null;
    }
  }
  if ((attachedName === null) !== (outboxHostDir === null)) {
    return null;
  }
  const rawHarnessPath = value['harnessPath'];
  let harnessPath: string | null;
  if (rawHarnessPath === null) {
    harnessPath = null;
  } else {
    harnessPath = absolutePath(rawHarnessPath);
    if (harnessPath === null) {
      return null;
    }
  }
  const rawHarnessReason = value['harnessReason'];
  let harnessReason: string | null;
  if (rawHarnessReason === null) {
    harnessReason = null;
  } else {
    harnessReason = nonEmptyString(rawHarnessReason);
    if (harnessReason === null) {
      return null;
    }
  }
  return {
    attachedName,
    state,
    startError,
    outboxHostDir,
    harnessPath,
    harnessReason,
    environment,
  };
}

export interface SandboxToolStatus {
  readonly usable: boolean;
  readonly reason: string | null;
  readonly sandboxName: string | null;
  readonly outboxHostDir: string | null;
}

function failureReasonForState(snapshot: WorkerSandboxSnapshot): string {
  switch (snapshot.state) {
    case 'starting':
      return 'starting';
    case 'not-ready':
    case 'terminating':
      return 'not ready';
    case 'stopped':
      return 'stopped';
    case 'missing':
      return 'missing';
    case 'failed':
      return `start failed: ${snapshot.startError ?? SANDBOX_START_FAILED_ERROR}`;
    case 'unavailable':
      return `${SANDBOX_HARNESS_UNAVAILABLE_PREFIX}${snapshot.harnessReason ?? SANDBOX_HARNESS_UNAVAILABLE_REASON}`;
    case 'live':
    case null:
      return SANDBOX_NO_ATTACHMENT_REASON;
  }
}

export function sandboxStatusFromSnapshot(snapshot: WorkerSandboxSnapshot): SandboxToolStatus {
  const attachedName = snapshot.attachedName;
  if (attachedName === null) {
    return {
      usable: false,
      reason: SANDBOX_NO_ATTACHMENT_REASON,
      sandboxName: null,
      outboxHostDir: null,
    };
  }
  const outboxHostDir =
    snapshot.outboxHostDir ?? defaultSandboxOutboxHostDir(snapshot.environment, attachedName);
  if (snapshot.harnessPath === null || snapshot.harnessReason !== null) {
    const reason = snapshot.harnessReason ?? SANDBOX_HARNESS_UNAVAILABLE_REASON;
    return {
      usable: false,
      reason: `${SANDBOX_HARNESS_UNAVAILABLE_PREFIX}${reason}`,
      sandboxName: attachedName,
      outboxHostDir,
    };
  }
  if (snapshot.state === 'live') {
    return { usable: true, reason: null, sandboxName: attachedName, outboxHostDir };
  }
  return {
    usable: false,
    reason: failureReasonForState(snapshot),
    sandboxName: attachedName,
    outboxHostDir,
  };
}

export function renderSandboxStatus(status: SandboxToolStatus): string {
  if (status.usable) {
    const lines = ['usable: yes', `sandbox: ${status.sandboxName ?? ''}`, 'state: Live'];
    lines.push(`repo mount: ${SANDBOX_CONTAINER_REPO_MOUNT}`);
    lines.push(`outbox: ${SANDBOX_CONTAINER_OUTBOX}`);
    lines.push(`outbox host dir: ${status.outboxHostDir ?? ''}`);
    return lines.join('\n');
  }
  const lines = ['usable: no', `reason: ${status.reason ?? ''}`];
  if (status.sandboxName !== null) {
    lines.push(`sandbox: ${status.sandboxName}`);
  }
  return lines.join('\n');
}

export function sandboxStatusText(snapshot: WorkerSandboxSnapshot): string {
  return renderSandboxStatus(sandboxStatusFromSnapshot(snapshot));
}

const OUTBOX_FILENAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;

export type OutboxFilenameResult =
  | { readonly ok: true; readonly filename: string | null }
  | { readonly ok: false; readonly error: string };

function validateOutboxFilename(
  value: unknown,
  extension: string,
  label: string,
): OutboxFilenameResult {
  if (value === undefined || value === null) {
    return { ok: true, filename: null };
  }
  if (typeof value !== 'string') {
    return { ok: false, error: `${label} filename must be a string.` };
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return { ok: true, filename: null };
  }
  if (
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('\u0000') ||
    trimmed.includes('..') ||
    !OUTBOX_FILENAME_PATTERN.test(trimmed)
  ) {
    return {
      ok: false,
      error: `${label} filename must be a plain file name inside the Outbox.`,
    };
  }
  if (trimmed.toLowerCase().endsWith(extension)) {
    return { ok: true, filename: trimmed };
  }
  if (trimmed.includes('.')) {
    return { ok: false, error: `${label} filename must end with ${extension}.` };
  }
  return { ok: true, filename: `${trimmed}${extension}` };
}

export function validateScreenshotFilename(value: unknown): OutboxFilenameResult {
  if (value === undefined || value === null) {
    return { ok: true, filename: null };
  }
  if (typeof value !== 'string') {
    return { ok: false, error: 'Screenshot filename must be a string.' };
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return { ok: true, filename: null };
  }
  if (
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('\u0000') ||
    trimmed.includes('..') ||
    !OUTBOX_FILENAME_PATTERN.test(trimmed)
  ) {
    return {
      ok: false,
      error: 'Screenshot filename must be a plain file name inside the Outbox.',
    };
  }
  return {
    ok: true,
    filename: trimmed.toLowerCase().endsWith('.png') ? trimmed : `${trimmed}.png`,
  };
}

function normalizePath(value: string): string {
  const segments: string[] = [];
  for (const segment of value.split('/')) {
    if (segment.length === 0 || segment === '.') {
      continue;
    }
    if (segment === '..') {
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  return `/${segments.join('/')}`;
}

export function sandboxOutboxContains(outboxHostDir: string, hostPath: string): boolean {
  const root = normalizePath(outboxHostDir);
  const target = normalizePath(hostPath);
  return target.startsWith(`${root}/`);
}

export type SandboxArgsResult =
  | { readonly ok: true; readonly args: readonly string[]; readonly timeoutMs: number }
  | { readonly ok: false; readonly error: string };

function argsError(error: string): { readonly ok: false; readonly error: string } {
  return { ok: false, error };
}

function validateSandboxName(name: string): string | null {
  return SANDBOX_NAME_PATTERN.test(name) ? null : 'Missing a valid attached Sandbox Name.';
}

function isStringArray(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.every((entry) => typeof entry === 'string' && !entry.includes('\u0000'))
  );
}

function requireRecord(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

function coordinate(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

const POINTER_BUTTONS = ['left', 'right', 'middle'] as const;
const SCROLL_DIRECTIONS = ['up', 'down', 'left', 'right'] as const;

function pointerButton(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  return typeof value === 'string' && POINTER_BUTTONS.some((button) => button === value)
    ? value
    : '';
}

export function sandboxRunHarnessArgs(name: string, input: unknown): SandboxArgsResult {
  const nameError = validateSandboxName(name);
  if (nameError !== null) {
    return argsError(nameError);
  }
  const record = requireRecord(input);
  const argv = record?.['argv'];
  if (!isStringArray(argv) || argv.length === 0 || argv[0]?.length === 0) {
    return argsError('sandbox_run needs a non-empty argv command array.');
  }
  return {
    ok: true,
    args: ['run', '--name', name, '--', ...argv],
    timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.run,
  };
}

export function sandboxLaunchHarnessArgs(name: string, input: unknown): SandboxArgsResult {
  const nameError = validateSandboxName(name);
  if (nameError !== null) {
    return argsError(nameError);
  }
  const record = requireRecord(input);
  const app = record?.['app'];
  const appArgs = record?.['args'];
  if (typeof app !== 'string' || app.trim().length === 0 || app.includes('\u0000')) {
    return argsError('sandbox_launch needs an app command to launch.');
  }
  if (appArgs !== undefined && !isStringArray(appArgs)) {
    return argsError('sandbox_launch args must be an array of strings.');
  }
  return {
    ok: true,
    args: ['launch', '--name', name, '--', app, ...(appArgs ?? [])],
    timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.launch,
  };
}

export type SandboxScreenshotArgsResult =
  | {
      readonly ok: true;
      readonly args: readonly string[];
      readonly timeoutMs: number;
      readonly hostPath: string | null;
    }
  | { readonly ok: false; readonly error: string };

export function sandboxScreenshotHarnessArgs(
  name: string,
  outboxHostDir: string,
  input: unknown,
): SandboxScreenshotArgsResult {
  const nameError = validateSandboxName(name);
  if (nameError !== null) {
    return argsError(nameError);
  }
  const record = requireRecord(input);
  const filename = validateScreenshotFilename(record?.['filename']);
  if (!filename.ok) {
    return argsError(filename.error);
  }
  if (filename.filename === null) {
    return {
      ok: true,
      args: ['screenshot', '--name', name],
      timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.screenshot,
      hostPath: null,
    };
  }
  const hostPath = `${outboxHostDir.replace(/\/+$/u, '')}/${filename.filename}`;
  return {
    ok: true,
    args: ['screenshot', '--name', name, hostPath],
    timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.screenshot,
    hostPath,
  };
}

export type SandboxRecordStartArgsResult =
  | {
      readonly ok: true;
      readonly args: readonly string[];
      readonly timeoutMs: number;
      readonly hostPath: string | null;
      readonly maxDuration: number;
      readonly fps: number;
    }
  | { readonly ok: false; readonly error: string };

const RECORD_DEFAULT_DURATION_SECONDS = 30;
const RECORD_MIN_DURATION_SECONDS = 1;
const RECORD_MAX_DURATION_SECONDS = 30;
const RECORD_DEFAULT_FPS = 10;
const RECORD_MIN_FPS = 2;
const RECORD_MAX_FPS = 15;

function recordBound(value: unknown, fallback: number, min: number, max: number): number | null {
  if (value === undefined) {
    return fallback;
  }
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : null;
}

export function sandboxRecordStartHarnessArgs(
  name: string,
  outboxHostDir: string,
  input: unknown,
): SandboxRecordStartArgsResult {
  const nameError = validateSandboxName(name);
  if (nameError !== null) {
    return argsError(nameError);
  }
  const record = requireRecord(input);
  const filename = validateOutboxFilename(record?.['filename'], '.webm', 'Recording');
  if (!filename.ok) {
    return argsError(filename.error);
  }
  const duration = recordBound(
    record?.['duration'],
    RECORD_DEFAULT_DURATION_SECONDS,
    RECORD_MIN_DURATION_SECONDS,
    RECORD_MAX_DURATION_SECONDS,
  );
  if (duration === null) {
    return argsError(
      `sandbox_record_start duration must be an integer from ${String(RECORD_MIN_DURATION_SECONDS)} to ${String(RECORD_MAX_DURATION_SECONDS)} seconds.`,
    );
  }
  const fps = recordBound(record?.['fps'], RECORD_DEFAULT_FPS, RECORD_MIN_FPS, RECORD_MAX_FPS);
  if (fps === null) {
    return argsError(
      `sandbox_record_start fps must be an integer from ${String(RECORD_MIN_FPS)} to ${String(RECORD_MAX_FPS)}.`,
    );
  }
  const args = [
    'record-start',
    '--name',
    name,
    '--duration',
    String(duration),
    '--fps',
    String(fps),
  ];
  const timeoutMs = SANDBOX_HARNESS_TIMEOUTS_MS.recordStart;
  if (filename.filename === null) {
    return { ok: true, args, timeoutMs, hostPath: null, maxDuration: duration, fps };
  }
  const hostPath = `${outboxHostDir.replace(/\/+$/u, '')}/${filename.filename}`;
  return { ok: true, args: [...args, hostPath], timeoutMs, hostPath, maxDuration: duration, fps };
}

export function sandboxRecordStopHarnessArgs(name: string): SandboxArgsResult {
  const nameError = validateSandboxName(name);
  if (nameError !== null) {
    return argsError(nameError);
  }
  return {
    ok: true,
    args: ['record-stop', '--name', name],
    timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.recordStop,
  };
}

export function sandboxWindowsHarnessArgs(name: string): SandboxArgsResult {
  const nameError = validateSandboxName(name);
  if (nameError !== null) {
    return argsError(nameError);
  }
  return {
    ok: true,
    args: ['windows', '--name', name],
    timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.windows,
  };
}

export const SANDBOX_A11Y_MIN_MAX_CHARS = 500;
export const SANDBOX_A11Y_MAX_MAX_CHARS = 30_000;
export const SANDBOX_A11Y_DEFAULT_MAX_CHARS = 12_000;
const SANDBOX_A11Y_TRUNCATED_MARKER = '\n… truncated';

export function sandboxA11yMaxChars(value: unknown): number | null {
  if (value === undefined || value === null) {
    return SANDBOX_A11Y_DEFAULT_MAX_CHARS;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  const rounded = Math.floor(value);
  return Math.min(SANDBOX_A11Y_MAX_MAX_CHARS, Math.max(SANDBOX_A11Y_MIN_MAX_CHARS, rounded));
}

export type SandboxA11yArgsResult =
  | {
      readonly ok: true;
      readonly args: readonly string[];
      readonly timeoutMs: number;
      readonly maxChars: number;
    }
  | { readonly ok: false; readonly error: string };

export function sandboxA11yHarnessArgs(name: string, input: unknown): SandboxA11yArgsResult {
  const nameError = validateSandboxName(name);
  if (nameError !== null) {
    return argsError(nameError);
  }
  const record = requireRecord(input);
  const rawWindow = record?.['window'];
  if (rawWindow !== undefined && rawWindow !== null && typeof rawWindow !== 'string') {
    return argsError('sandbox_a11y window must be a string substring.');
  }
  const window = typeof rawWindow === 'string' ? rawWindow.trim() : '';
  if (window.includes('\u0000')) {
    return argsError('sandbox_a11y window must not contain control characters.');
  }
  const maxChars = sandboxA11yMaxChars(record?.['maxChars']);
  if (maxChars === null) {
    return argsError('sandbox_a11y maxChars must be a number.');
  }
  const args = ['a11y', '--name', name];
  if (window.length > 0) {
    args.push('--window', window);
  }
  args.push('--max-chars', String(maxChars));
  return { ok: true, args, timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.a11y, maxChars };
}

export interface SandboxA11yRender {
  readonly text: string;
  readonly windowCount: number;
  readonly nodeCount: number;
  readonly truncated: boolean;
}

function a11yString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function a11yRect(value: unknown): string | null {
  if (!isRecord(value)) {
    return null;
  }
  const x = value['x'];
  const y = value['y'];
  const width = value['width'];
  const height = value['height'];
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  return `@${String(x)},${String(y)} ${String(width)}x${String(height)}`;
}

function a11yNodeLine(node: Record<string, unknown>): string {
  const role = a11yString(node['role']) || 'unknown';
  const name = a11yString(node['name']);
  const text = a11yString(node['text']);
  const parts = [role];
  if (name.length > 0) {
    parts.push(JSON.stringify(name));
  }
  if (text.length > 0 && text !== name) {
    parts.push(JSON.stringify(text));
  }
  const rect = a11yRect(node);
  if (rect !== null) {
    parts.push(rect);
  }
  return `  ${parts.join(' ')}`;
}

function a11yWindowLines(window: Record<string, unknown>): string[] {
  const title = a11yString(window['title']);
  const app = a11yString(window['app']);
  const parts = [`window ${JSON.stringify(title)} (${app})`];
  const rect = a11yRect(window['rect']);
  if (rect !== null) {
    parts.push(`rect ${rect}`);
  }
  const screen = a11yRect(window['screen']);
  if (screen !== null) {
    parts.push(`screen ${screen}`);
  }
  const nodes = window['nodes'];
  const entries = Array.isArray(nodes) ? nodes.filter(isRecord) : [];
  return [parts.join(' '), ...entries.map(a11yNodeLine)];
}

export function renderSandboxA11y(
  payload: unknown,
  options: { readonly sandboxName: string; readonly maxChars: number },
): SandboxA11yRender | null {
  if (!isRecord(payload) || !Array.isArray(payload['windows'])) {
    return null;
  }
  const windows = payload['windows'].filter(isRecord);
  const truncated = payload['truncated'] === true;
  const lines = [`sandbox: ${options.sandboxName}`];
  const nodeCount = windows.reduce((total, window) => {
    const nodes = window['nodes'];
    return total + (Array.isArray(nodes) ? nodes.length : 0);
  }, 0);
  if (windows.length === 0) {
    lines.push('no accessible windows');
  }
  for (const window of windows) {
    lines.push(...a11yWindowLines(window));
  }
  if (truncated) {
    lines.push('truncated: more nodes omitted; narrow with window or raise maxChars');
  }
  const note = a11yString(payload['note']);
  if (note.length > 0) {
    lines.push(`note: ${note}`);
  }
  let text = lines.join('\n');
  if (text.length > options.maxChars) {
    const keep = Math.max(0, options.maxChars - SANDBOX_A11Y_TRUNCATED_MARKER.length);
    text = `${text.slice(0, keep).replace(/\s+$/u, '')}${SANDBOX_A11Y_TRUNCATED_MARKER}`;
  }
  return { text, windowCount: windows.length, nodeCount, truncated };
}

export function sandboxClickHarnessArgs(
  verb: 'click' | 'doubleclick',
  name: string,
  input: unknown,
): SandboxArgsResult {
  const nameError = validateSandboxName(name);
  if (nameError !== null) {
    return argsError(nameError);
  }
  const record = requireRecord(input);
  const x = coordinate(record?.['x']);
  const y = coordinate(record?.['y']);
  const button = pointerButton(record?.['button']);
  if (x === null || y === null) {
    return argsError(`${verb} needs non-negative integer x and y coordinates.`);
  }
  if (button === '') {
    return argsError(`${verb} button must be left, right, or middle.`);
  }
  const args = [verb, '--name', name, String(x), String(y)];
  if (button !== null) {
    args.push(button);
  }
  return { ok: true, args, timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.pointer };
}

export function sandboxDragHarnessArgs(name: string, input: unknown): SandboxArgsResult {
  const nameError = validateSandboxName(name);
  if (nameError !== null) {
    return argsError(nameError);
  }
  const record = requireRecord(input);
  const x1 = coordinate(record?.['x1']);
  const y1 = coordinate(record?.['y1']);
  const x2 = coordinate(record?.['x2']);
  const y2 = coordinate(record?.['y2']);
  const button = pointerButton(record?.['button']);
  if (x1 === null || y1 === null || x2 === null || y2 === null) {
    return argsError('drag needs non-negative integer x1, y1, x2, and y2 coordinates.');
  }
  if (button === '') {
    return argsError('drag button must be left, right, or middle.');
  }
  const args = ['drag', '--name', name, String(x1), String(y1), String(x2), String(y2)];
  if (button !== null) {
    args.push(button);
  }
  return { ok: true, args, timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.pointer };
}

export function sandboxScrollHarnessArgs(name: string, input: unknown): SandboxArgsResult {
  const nameError = validateSandboxName(name);
  if (nameError !== null) {
    return argsError(nameError);
  }
  const record = requireRecord(input);
  const x = coordinate(record?.['x']);
  const y = coordinate(record?.['y']);
  const direction = record?.['direction'];
  if (x === null || y === null) {
    return argsError('scroll needs non-negative integer x and y coordinates.');
  }
  if (
    typeof direction !== 'string' ||
    !SCROLL_DIRECTIONS.some((candidate) => candidate === direction)
  ) {
    return argsError('scroll direction must be up, down, left, or right.');
  }
  const rawSteps = record?.['steps'];
  let steps: number | null = null;
  if (rawSteps !== undefined && rawSteps !== null) {
    if (typeof rawSteps !== 'number' || !Number.isInteger(rawSteps) || rawSteps <= 0) {
      return argsError('scroll steps must be a positive integer.');
    }
    steps = rawSteps;
  }
  const args = ['scroll', '--name', name, String(x), String(y), direction];
  if (steps !== null) {
    args.push(String(steps));
  }
  return { ok: true, args, timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.pointer };
}

export function sandboxTypeHarnessArgs(name: string, input: unknown): SandboxArgsResult {
  const nameError = validateSandboxName(name);
  if (nameError !== null) {
    return argsError(nameError);
  }
  const record = requireRecord(input);
  const text = record?.['text'];
  if (typeof text !== 'string') {
    return argsError('sandbox_type needs a text string.');
  }
  if (/[^\x20-\x7E]/u.test(text)) {
    return argsError('sandbox_type accepts printable ASCII only; use sandbox_key for other keys.');
  }
  return {
    ok: true,
    args: ['type', '--name', name, text],
    timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.keyboard,
  };
}

const KEY_COMBO_PATTERN = /^[A-Za-z0-9]+(?:\+[A-Za-z0-9]+)*$/u;

export function sandboxKeyHarnessArgs(name: string, input: unknown): SandboxArgsResult {
  const nameError = validateSandboxName(name);
  if (nameError !== null) {
    return argsError(nameError);
  }
  const record = requireRecord(input);
  const combo = record?.['combo'];
  if (typeof combo !== 'string' || !KEY_COMBO_PATTERN.test(combo.trim())) {
    return argsError('sandbox_key needs a combo such as ctrl+s or Return.');
  }
  return {
    ok: true,
    args: ['key', '--name', name, combo.trim()],
    timeoutMs: SANDBOX_HARNESS_TIMEOUTS_MS.keyboard,
  };
}
