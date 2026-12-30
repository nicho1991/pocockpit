import { SANDBOX_NAME_PATTERN } from './attachment-store';
import type { DraftSandboxStatus } from './draft-sandbox';
import { isRecord } from './record';

export const SANDBOX_MANAGED_BY_LABEL = 'org.kde-sandbox.managed-by';
export const SANDBOX_MANAGED_BY_VALUE = 'kde-harness';
export const SANDBOX_OWNER_LABEL = 'org.kde-sandbox.owner';
export const SANDBOX_OWNER_ENV = 'KDE_SANDBOX_OWNER';
export const SANDBOX_APP_OWNER = 'pocockpit';
export const SANDBOX_NAME_LABEL = 'org.kde-sandbox.sandbox-name';
export const SANDBOX_REPO_LABEL = 'org.kde-sandbox.repo';
export const SANDBOX_OUTBOX_LABEL = 'org.kde-sandbox.outbox';
export const SANDBOX_SIZE_LABEL = 'org.kde-sandbox.size';
export const SANDBOX_CONTAINER_PREFIX = 'kde-sandbox-';
export const SANDBOX_RUNTIME_ROOT_NAME = 'kde-sandbox';
export const SANDBOX_DEFAULT_RUNTIME_BASE = '/tmp';
export const SANDBOX_MIN_RUNTIME_FREE_BYTES = 64 * 1024 * 1024;
export const SANDBOX_DRM_RENDER_NODE = '/dev/dri/renderD128';
export const SANDBOX_DRM_MISSING_REASON = `DRM render node ${SANDBOX_DRM_RENDER_NODE} is missing`;
export const SANDBOX_HARNESS_UNAVAILABLE_REASON = 'Harness is not reachable';

export interface SandboxEnvironment {
  readonly XDG_RUNTIME_DIR: string;
  readonly HOME: string;
}

export function resolveSandboxEnvironment(
  env: Readonly<Record<string, string | undefined>>,
  fallbackHome: string,
): SandboxEnvironment {
  const runtime = env['XDG_RUNTIME_DIR']?.trim() ?? '';
  const home = env['HOME']?.trim() ?? '';
  return {
    XDG_RUNTIME_DIR: runtime.length > 0 ? runtime : SANDBOX_DEFAULT_RUNTIME_BASE,
    HOME: home.length > 0 ? home : fallbackHome,
  };
}

export function sandboxRuntimeRoot(environment: SandboxEnvironment): string {
  return `${environment.XDG_RUNTIME_DIR.replace(/\/+$/u, '')}/${SANDBOX_RUNTIME_ROOT_NAME}`;
}

export function sandboxRuntimeDir(environment: SandboxEnvironment, name: string): string {
  return `${sandboxRuntimeRoot(environment)}/${name}`;
}

export const SANDBOX_OBSERVED_STATES = ['live', 'not-ready', 'stopped'] as const;
export type SandboxObservedState = (typeof SANDBOX_OBSERVED_STATES)[number];

export const SANDBOX_STATES = [
  'live',
  'starting',
  'not-ready',
  'stopped',
  'missing',
  'failed',
] as const;

export const SANDBOX_DERIVED_STATES = [...SANDBOX_STATES, 'terminating', 'unavailable'] as const;
export type SandboxDerivedState = (typeof SANDBOX_DERIVED_STATES)[number];

export const SANDBOX_STATE_LABELS: Readonly<Record<SandboxDerivedState, string>> = {
  live: 'Live',
  starting: 'Starting',
  'not-ready': 'Not ready',
  stopped: 'Stopped',
  missing: 'Missing',
  failed: 'Start failed',
  terminating: 'Terminating…',
  unavailable: 'Unavailable',
};

export const SANDBOX_CHIP_STATE_LABELS: Readonly<Record<SandboxDerivedState, string>> = {
  live: 'live',
  starting: 'starting',
  'not-ready': 'not ready',
  stopped: 'stopped',
  missing: 'missing',
  failed: 'start failed',
  terminating: 'terminating',
  unavailable: 'unavailable',
};

export const SANDBOX_START_PHASE_LABELS: Readonly<Record<SandboxOperationPhase, string | null>> = {
  starting: 'Starting…',
  building: 'Building image…',
  failed: null,
  terminating: 'Terminating…',
  'terminate-failed': null,
};

export function isSandboxObservedState(value: unknown): value is SandboxObservedState {
  return SANDBOX_OBSERVED_STATES.some((state) => state === value);
}

export interface InspectedContainer {
  readonly id: string;
  readonly containerName: string;
  readonly podmanState: string;
  readonly labels: Readonly<Record<string, string>>;
  readonly mounts: Readonly<Record<string, string>>;
  readonly createdAt: string | null;
}

export interface SandboxRuntimeStateFile {
  readonly repo: string | null;
  readonly outbox: string | null;
  readonly size: string | null;
  readonly createdAt: string | null;
}

export interface SandboxObservation {
  readonly name: string;
  readonly state: SandboxObservedState;
  readonly podmanState: string;
  readonly containerId: string;
  readonly nestedReady: boolean;
  readonly repoMount: string | null;
  readonly outbox: string | null;
  readonly size: string | null;
  readonly createdAt: string | null;
  readonly runtimeStateDir: string;
  readonly owner?: string | null;
}

export type SandboxInventory =
  | {
      readonly available: true;
      readonly reason: null;
      readonly sandboxes: readonly SandboxObservation[];
    }
  | {
      readonly available: false;
      readonly reason: string;
      readonly sandboxes: readonly SandboxObservation[];
    };

export interface SessionSandboxAttachment {
  readonly sandboxName: string;
  readonly sessionId: string;
  readonly sessionTitle: string;
  readonly sessionRunning: boolean;
}

export const SANDBOX_OPERATION_PHASES = [
  'starting',
  'building',
  'failed',
  'terminating',
  'terminate-failed',
] as const;
export type SandboxOperationPhase = (typeof SANDBOX_OPERATION_PHASES)[number];

export interface SandboxOperation {
  readonly sandboxName: string | null;
  readonly sessionId: string | null;
  readonly phase: SandboxOperationPhase;
  readonly error: string | null;
}

export interface SandboxSnapshot {
  readonly inventory: SandboxInventory;
  readonly drmAvailable: boolean;
  readonly drmReason: string | null;
  readonly harnessAvailable: boolean;
  readonly runtimeFreeBytes?: number | null;
  readonly refreshedAt: string;
  readonly attachments: readonly SessionSandboxAttachment[];
  readonly operations: readonly SandboxOperation[];
  readonly draftSandboxes: readonly DraftSandboxStatus[];
}

export function sandboxRuntimeSpaceReason(
  freeBytes: number | null | undefined,
  minimum: number = SANDBOX_MIN_RUNTIME_FREE_BYTES,
): string | null {
  if (freeBytes === null || freeBytes === undefined || freeBytes >= minimum) {
    return null;
  }
  const freeMiB = (freeBytes / (1024 * 1024)).toFixed(1);
  const minimumMiB = (minimum / (1024 * 1024)).toFixed(0);
  return (
    `$XDG_RUNTIME_DIR has only ${freeMiB} MiB free; the Sandbox runtime state needs at least ` +
    `${minimumMiB} MiB. Stop stale Sandboxes or free space before starting one.`
  );
}

export function emptySandboxInventory(reason: string): SandboxInventory {
  return { available: false, reason, sandboxes: [] };
}

export const EMPTY_SANDBOX_SNAPSHOT: SandboxSnapshot = {
  inventory: emptySandboxInventory('Sandbox observation is not available.'),
  drmAvailable: true,
  drmReason: null,
  harnessAvailable: true,
  refreshedAt: '',
  attachments: [],
  operations: [],
  draftSandboxes: [],
};

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function parseStringRecord(value: unknown): Record<string, string> | null {
  if (!isRecord(value)) {
    return null;
  }
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string') {
      result[key] = entry;
    }
  }
  return result;
}

function parseMounts(value: unknown): Record<string, string> | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const mounts: Record<string, string> = {};
  for (const entry of value) {
    if (!isRecord(entry)) {
      continue;
    }
    const destination = nonEmptyString(entry['Destination']);
    const source = nonEmptyString(entry['Source']);
    if (destination !== null && source !== null) {
      mounts[destination] = source;
    }
  }
  return mounts;
}

function parseInspectedContainer(value: unknown): InspectedContainer | null {
  if (!isRecord(value)) {
    return null;
  }
  const id = nonEmptyString(value['Id']);
  const containerName = nonEmptyString(value['Name'])?.replace(/^\//u, '') ?? null;
  const state = isRecord(value['State']) ? nonEmptyString(value['State']['Status']) : null;
  if (id === null || containerName === null || state === null) {
    return null;
  }
  const config = isRecord(value['Config']) ? value['Config'] : null;
  const labels = config === null ? null : parseStringRecord(config['Labels']);
  const mounts = parseMounts(value['Mounts']);
  if (labels === null || mounts === null) {
    return null;
  }
  const createdAt = typeof value['Created'] === 'string' ? value['Created'] : null;
  return { id, containerName, podmanState: state, labels, mounts, createdAt };
}

export function parsePodmanInspect(value: unknown): readonly InspectedContainer[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const containers: InspectedContainer[] = [];
  for (const entry of value) {
    const parsed = parseInspectedContainer(entry);
    if (parsed !== null) {
      containers.push(parsed);
    }
  }
  return containers;
}

export function parsePodmanContainerNames(stdout: string): readonly string[] {
  return stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export function managedSandboxName(container: InspectedContainer): string | null {
  if (container.labels[SANDBOX_MANAGED_BY_LABEL] !== SANDBOX_MANAGED_BY_VALUE) {
    return null;
  }
  if (!container.containerName.startsWith(SANDBOX_CONTAINER_PREFIX)) {
    return null;
  }
  const labelled = container.labels[SANDBOX_NAME_LABEL]?.trim() ?? '';
  if (SANDBOX_NAME_PATTERN.test(labelled)) {
    return labelled;
  }
  const derived = container.containerName.slice(SANDBOX_CONTAINER_PREFIX.length);
  return SANDBOX_NAME_PATTERN.test(derived) ? derived : null;
}

export function parseNestedReadyFile(content: string | null): boolean {
  if (content === null || content.trim().length === 0) {
    return false;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return false;
  }
  return isRecord(parsed) && Boolean(parsed['ready']);
}

export function parseSandboxStateFile(content: string | null): SandboxRuntimeStateFile | null {
  if (content === null || content.trim().length === 0) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) {
    return null;
  }
  const rawCreated = parsed['created_at'];
  const createdAt =
    typeof rawCreated === 'number' && Number.isFinite(rawCreated)
      ? new Date(rawCreated * 1000).toISOString()
      : nonEmptyString(rawCreated);
  return {
    repo: nonEmptyString(parsed['repo']),
    outbox: nonEmptyString(parsed['outbox']),
    size: nonEmptyString(parsed['size']),
    createdAt,
  };
}

export function deriveSandboxState(
  podmanState: string,
  nestedReady: boolean,
): SandboxObservedState {
  if (podmanState.trim().toLowerCase() !== 'running') {
    return 'stopped';
  }
  return nestedReady ? 'live' : 'not-ready';
}

export interface SandboxRuntimeFiles {
  readonly nestedReady: string | null;
  readonly state: string | null;
}

export function observeSandbox(
  container: InspectedContainer,
  name: string,
  runtime: SandboxRuntimeFiles,
  environment: SandboxEnvironment,
): SandboxObservation {
  const stateFile = parseSandboxStateFile(runtime.state);
  const nestedReady = parseNestedReadyFile(runtime.nestedReady);
  const repoMount =
    nonEmptyString(container.mounts['/work']) ??
    nonEmptyString(container.labels[SANDBOX_REPO_LABEL]) ??
    stateFile?.repo ??
    null;
  const outbox =
    nonEmptyString(container.mounts['/out']) ??
    nonEmptyString(container.labels[SANDBOX_OUTBOX_LABEL]) ??
    stateFile?.outbox ??
    null;
  const size = nonEmptyString(container.labels[SANDBOX_SIZE_LABEL]) ?? stateFile?.size ?? null;
  const createdAt = container.createdAt ?? stateFile?.createdAt ?? null;
  const owner = nonEmptyString(container.labels[SANDBOX_OWNER_LABEL]);
  return {
    name,
    state: deriveSandboxState(container.podmanState, nestedReady),
    podmanState: container.podmanState,
    containerId: container.id,
    nestedReady,
    repoMount,
    outbox,
    size,
    createdAt,
    runtimeStateDir: sandboxRuntimeDir(environment, name),
    ...(owner !== null ? { owner } : {}),
  };
}

export function sortObservedSandboxes(
  sandboxes: readonly SandboxObservation[],
): readonly SandboxObservation[] {
  return [...sandboxes].sort((left, right) => compareNames(left.name, right.name));
}

export const SANDBOX_FILTERS = ['all', 'live', 'linked', 'unlinked', 'failed'] as const;
export type SandboxFilter = (typeof SANDBOX_FILTERS)[number];

export const SANDBOX_FILTER_LABELS: Readonly<Record<SandboxFilter, string>> = {
  all: 'All',
  live: 'Live',
  linked: 'Linked',
  unlinked: 'Unlinked',
  failed: 'Start failed',
};

export interface SandboxRow {
  readonly name: string;
  readonly state: SandboxDerivedState;
  readonly repoMount: string | null;
  readonly outbox: string | null;
  readonly sessionId: string | null;
  readonly sessionTitle: string | null;
  readonly sessionRunning: boolean;
  readonly error: string | null;
  readonly terminateError: string | null;
  readonly phaseLabel: string | null;
  readonly hasContainer: boolean;
}

export const SANDBOX_START_FAILED_ERROR = 'Start failed.';

function derivedStateFor(
  observed: SandboxObservedState | null,
  operation: SandboxOperation | null,
  inventoryAvailable: boolean,
): SandboxDerivedState {
  if (operation?.phase === 'starting' || operation?.phase === 'building') {
    return 'starting';
  }
  if (operation?.phase === 'terminating') {
    return 'terminating';
  }
  if (!inventoryAvailable) {
    return 'unavailable';
  }
  if (observed === 'live') {
    return 'live';
  }
  if (operation?.phase === 'failed') {
    return 'failed';
  }
  return observed ?? 'missing';
}

function sandboxRow(
  name: string,
  observed: SandboxObservedState | null,
  mounts: { readonly repoMount: string | null; readonly outbox: string | null },
  attachment: SessionSandboxAttachment | null,
  operation: SandboxOperation | null,
  inventoryAvailable: boolean,
): SandboxRow {
  const state = derivedStateFor(observed, operation, inventoryAvailable);
  return {
    name,
    state,
    repoMount: mounts.repoMount,
    outbox: mounts.outbox,
    sessionId: attachment?.sessionId ?? null,
    sessionTitle: attachment?.sessionTitle ?? null,
    sessionRunning: attachment?.sessionRunning ?? false,
    error: state === 'failed' ? (operation?.error ?? SANDBOX_START_FAILED_ERROR) : null,
    terminateError: operation?.phase === 'terminate-failed' ? (operation.error ?? null) : null,
    phaseLabel: operation === null ? null : SANDBOX_START_PHASE_LABELS[operation.phase],
    hasContainer: observed !== null,
  };
}

export function projectSandboxRows(snapshot: SandboxSnapshot): readonly SandboxRow[] {
  const attachmentByName = new Map(
    snapshot.attachments.map((attachment) => [attachment.sandboxName, attachment]),
  );
  const operationByName = new Map<string, SandboxOperation>();
  for (const operation of snapshot.operations) {
    if (operation.sandboxName !== null) {
      operationByName.set(operation.sandboxName, operation);
    }
  }
  const inventoryAvailable = snapshot.inventory.available;
  const rows: SandboxRow[] = [];
  const observed = new Set<string>();
  for (const sandbox of snapshot.inventory.sandboxes) {
    observed.add(sandbox.name);
    rows.push(
      sandboxRow(
        sandbox.name,
        sandbox.state,
        { repoMount: sandbox.repoMount, outbox: sandbox.outbox },
        attachmentByName.get(sandbox.name) ?? null,
        operationByName.get(sandbox.name) ?? null,
        inventoryAvailable,
      ),
    );
  }
  for (const attachment of snapshot.attachments) {
    if (observed.has(attachment.sandboxName)) {
      continue;
    }
    rows.push(
      sandboxRow(
        attachment.sandboxName,
        null,
        { repoMount: null, outbox: null },
        attachment,
        operationByName.get(attachment.sandboxName) ?? null,
        inventoryAvailable,
      ),
    );
  }
  return rows;
}

export function sandboxRowForSession(
  snapshot: SandboxSnapshot,
  sessionId: string,
): SandboxRow | null {
  return projectSandboxRows(snapshot).find((row) => row.sessionId === sessionId) ?? null;
}

export function isUnlinkedSandbox(row: SandboxRow): boolean {
  return row.sessionId === null;
}

export function sandboxChipLabel(row: SandboxRow): string {
  return `${row.name} · ${SANDBOX_CHIP_STATE_LABELS[row.state]}`;
}

export type SessionSandboxAffordance =
  | { readonly kind: 'chip'; readonly chip: string; readonly row: SandboxRow }
  | {
      readonly kind: 'start';
      readonly enabled: boolean;
      readonly reason: string | null;
    }
  | { readonly kind: 'none' };

export function sessionSandboxAffordance(
  snapshot: SandboxSnapshot,
  session: { readonly id: string; readonly running: boolean },
): SessionSandboxAffordance {
  const row = sandboxRowForSession(snapshot, session.id);
  if (row !== null) {
    return { kind: 'chip', chip: sandboxChipLabel(row), row };
  }
  if (!session.running) {
    return { kind: 'none' };
  }
  const reason = sandboxStartBlockReason(sandboxActionContext(snapshot));
  return { kind: 'start', enabled: reason === null, reason };
}

export function matchesSandboxFilter(row: SandboxRow, filter: SandboxFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'live':
      return row.state === 'live';
    case 'linked':
      return !isUnlinkedSandbox(row);
    case 'unlinked':
      return isUnlinkedSandbox(row);
    case 'failed':
      return row.state === 'failed';
  }
}

export function sandboxSortRank(row: SandboxRow): number {
  const unlinked = isUnlinkedSandbox(row);
  if (row.state === 'failed' && unlinked) {
    return 0;
  }
  if (unlinked) {
    return 1;
  }
  if (row.state === 'failed') {
    return 2;
  }
  if (row.state === 'starting') {
    return 3;
  }
  if (row.state === 'live') {
    return 4;
  }
  if (row.state === 'not-ready') {
    return 5;
  }
  if (row.state === 'stopped') {
    return 6;
  }
  return row.state === 'missing' ? 7 : 8;
}

function compareNames(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

export function sortSandboxRows(rows: readonly SandboxRow[]): readonly SandboxRow[] {
  return [...rows].sort((left, right) => {
    const rank = sandboxSortRank(left) - sandboxSortRank(right);
    if (rank !== 0) {
      return rank;
    }
    return compareNames(left.name, right.name);
  });
}

export interface SandboxCounts {
  readonly total: number;
  readonly live: number;
  readonly linked: number;
  readonly unlinked: number;
  readonly startFailed: number;
  readonly attention: number;
  readonly filters: Readonly<Record<SandboxFilter, number>>;
}

export function sandboxCounts(rows: readonly SandboxRow[]): SandboxCounts {
  const unlinked = rows.filter(isUnlinkedSandbox).length;
  const live = rows.filter((row) => matchesSandboxFilter(row, 'live')).length;
  const startFailed = rows.filter((row) => matchesSandboxFilter(row, 'failed')).length;
  return {
    total: rows.length,
    live,
    linked: rows.length - unlinked,
    unlinked,
    startFailed,
    attention: rows.filter((row) => isUnlinkedSandbox(row) || row.state === 'failed').length,
    filters: {
      all: rows.length,
      live,
      linked: rows.length - unlinked,
      unlinked,
      failed: startFailed,
    },
  };
}

export function sandboxCountLine(count: number): string {
  return `${String(count)} ${count === 1 ? 'Sandbox' : 'Sandboxes'} on this machine.`;
}

export function sandboxSummaryLine(counts: SandboxCounts): string {
  return `${String(counts.live)} live · ${String(counts.unlinked)} unlinked · ${String(counts.startFailed)} start failed`;
}

export function sandboxAttentionWarning(counts: SandboxCounts): string | null {
  return counts.attention > 0 ? `⚠ ${String(counts.attention)} needs attention` : null;
}

export function sandboxesUnavailableBanner(reason: string | null): string {
  const text = reason?.trim() ?? '';
  return `Sandboxes unavailable — ${text.length > 0 ? text : SANDBOX_HARNESS_UNAVAILABLE_REASON}`;
}

export function sandboxesDrmBanner(reason: string | null): string {
  const text = reason?.trim() ?? '';
  return `Cannot start Sandboxes — ${text.length > 0 ? text : SANDBOX_DRM_MISSING_REASON}`;
}

export const SANDBOX_COPY = {
  thisSessionTitle: 'This Session',
  noFocusedSessionMeta: 'No Session focused',
  noFocusedSession: 'No Session focused.',
  noLinkedSandbox: 'No Sandbox linked to this Session.',
  unlinkedLine: 'Unlinked — no Session references this Sandbox',
  noInventory: 'No Sandbox inventory available.',
  noSandboxes: 'No Sandboxes on this machine.',
  noMatches: 'No Sandboxes match this filter.',
  trayHint: 'Open',
  allSandboxesTitle: 'All Sandboxes',
} as const;

export function sandboxEmptyListCopy(
  inventoryAvailable: boolean,
  totalCount: number,
): string | null {
  if (!inventoryAvailable) {
    return SANDBOX_COPY.noInventory;
  }
  return totalCount === 0 ? SANDBOX_COPY.noSandboxes : SANDBOX_COPY.noMatches;
}

export interface SandboxFact {
  readonly label: string;
  readonly value: string;
  readonly mono: boolean;
}

export function sandboxFacts(row: SandboxRow): readonly SandboxFact[] {
  const fact = (label: string, value: string | null, mono: boolean): SandboxFact => ({
    label,
    value: value !== null && value.length > 0 ? value : '—',
    mono,
  });
  return [
    fact('State', SANDBOX_STATE_LABELS[row.state], false),
    fact('Sandbox Name', row.name, true),
    fact('Repo Mount', row.repoMount, true),
    fact('Outbox', row.outbox, true),
  ];
}

export function sandboxRowStatusLine(row: SandboxRow): string | null {
  if (row.terminateError !== null) {
    return `Terminate failed: ${row.terminateError}`;
  }
  if (row.error !== null) {
    return `Start failed: ${row.error}`;
  }
  return row.phaseLabel;
}

export function defaultSandboxSelection(
  rows: readonly SandboxRow[],
  selectedName: string | null,
): string | null {
  if (selectedName !== null && rows.some((row) => row.name === selectedName)) {
    return selectedName;
  }
  return rows.length > 0 ? (rows[0]?.name ?? null) : null;
}

export function moveSandboxSelection(
  rows: readonly SandboxRow[],
  selectedName: string | null,
  delta: number,
): string | null {
  if (rows.length === 0) {
    return null;
  }
  const current = defaultSandboxSelection(rows, selectedName);
  const index = rows.findIndex((row) => row.name === current);
  const start = index < 0 ? 0 : index;
  const next = (((start + delta) % rows.length) + rows.length) % rows.length;
  return rows[next]?.name ?? null;
}

export type SandboxActionKind = 'start' | 'retry-start' | 'terminate';

export interface SandboxAction {
  readonly kind: SandboxActionKind;
  readonly label: string;
  readonly enabled: boolean;
  readonly reason: string | null;
}

export interface SandboxActionContext {
  readonly sessionRunning: boolean;
  readonly inventoryAvailable: boolean;
  readonly unavailableReason: string | null;
  readonly drmAvailable: boolean;
  readonly drmReason: string | null;
  readonly runtimeFreeBytes?: number | null | undefined;
}

export function sandboxStartBlockReason(context: SandboxActionContext): string | null {
  if (!context.inventoryAvailable) {
    return sandboxesUnavailableBanner(context.unavailableReason);
  }
  if (!context.drmAvailable) {
    return `Cannot start Sandbox — ${context.drmReason ?? SANDBOX_DRM_MISSING_REASON}`;
  }
  const runtimeSpaceReason = sandboxRuntimeSpaceReason(context.runtimeFreeBytes);
  if (runtimeSpaceReason !== null) {
    return `Cannot start Sandbox — ${runtimeSpaceReason}`;
  }
  return null;
}

export function sandboxActionContext(
  snapshot: SandboxSnapshot,
  sessionRunning = false,
): SandboxActionContext {
  return {
    sessionRunning,
    inventoryAvailable: snapshot.inventory.available,
    unavailableReason: snapshot.inventory.available ? null : snapshot.inventory.reason,
    drmAvailable: snapshot.drmAvailable,
    drmReason: snapshot.drmReason,
    runtimeFreeBytes: snapshot.runtimeFreeBytes,
  };
}

export const SANDBOX_SESSION_NOT_RUNNING_REASON = 'Session not running';
export const SANDBOX_TERMINATE_IN_PROGRESS_REASON = 'A Sandbox termination is in progress.';
export const SANDBOX_START_IN_PROGRESS_REASON = 'A Sandbox start is in progress.';

export function projectSandboxActions(
  row: SandboxRow,
  context: SandboxActionContext,
): readonly SandboxAction[] {
  const unavailableReason = context.inventoryAvailable
    ? null
    : sandboxesUnavailableBanner(context.unavailableReason);
  if (row.state === 'terminating') {
    return [
      {
        kind: 'terminate',
        label: 'Terminating…',
        enabled: false,
        reason: SANDBOX_TERMINATE_IN_PROGRESS_REASON,
      },
    ];
  }
  const terminate: SandboxAction = {
    kind: 'terminate',
    label: 'Terminate',
    enabled: unavailableReason === null,
    reason: unavailableReason,
  };
  const actions: SandboxAction[] = [];
  const linkable = !isUnlinkedSandbox(row);
  const startReason = context.sessionRunning
    ? sandboxStartBlockReason(context)
    : SANDBOX_SESSION_NOT_RUNNING_REASON;
  if (linkable && row.state === 'starting') {
    actions.push({
      kind: 'start',
      label: 'Start Sandbox',
      enabled: false,
      reason: SANDBOX_START_IN_PROGRESS_REASON,
    });
  } else if (linkable && (row.state === 'stopped' || row.state === 'missing')) {
    actions.push({
      kind: 'start',
      label: 'Start Sandbox',
      enabled: startReason === null,
      reason: startReason,
    });
  } else if (linkable && row.state === 'failed') {
    actions.push({
      kind: 'retry-start',
      label: 'Retry start',
      enabled: startReason === null,
      reason: startReason,
    });
  }
  actions.push(terminate);
  return actions;
}
