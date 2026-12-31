import { isRecord } from './record';
import { DEFAULT_SETTINGS_TAB, isSettingsTabId } from './settings';
import type { SettingsTabId } from './settings';

export const FOOTPRINT_GROUP_IDS = ['app-data', 'sandboxes', 'temp', 'repos'] as const;

export type FootprintGroupId = (typeof FOOTPRINT_GROUP_IDS)[number];

export interface FootprintGroupDefinition {
  readonly id: FootprintGroupId;
  readonly title: string;
  readonly blurb: string;
}

export const FOOTPRINT_GROUPS = [
  {
    id: 'app-data',
    title: 'App data',
    blurb: 'Pocockpit config, state, and pi terminal transcripts.',
  },
  {
    id: 'sandboxes',
    title: 'Sandboxes',
    blurb: 'KDE Sandbox outboxes and logs, runtime snapshots, and podman image/containers.',
  },
  {
    id: 'temp',
    title: 'Temp & agent scratch',
    blurb: 'Agent temp dirs, subagent runs, caches, bash logs, and loose proof files.',
  },
  {
    id: 'repos',
    title: 'Repos',
    blurb: 'Linked worktrees and local/remote branches in Project Directories.',
  },
] as const satisfies readonly FootprintGroupDefinition[];

export const DEFAULT_FOOTPRINT_GROUP: FootprintGroupId = 'sandboxes';

export const FOOTPRINT_ITEM_STATUSES = ['safe', 'report', 'info'] as const;

export type FootprintItemStatus = (typeof FOOTPRINT_ITEM_STATUSES)[number];

export const FOOTPRINT_SAFE_STATUS_LABELS = ['Orphan', 'Stale', 'Merged'] as const;

export const FOOTPRINT_INFO_STATUS_LABELS = ['App-owned', 'Live', 'Kept', 'Clean'] as const;

export const FOOTPRINT_REPORT_STATUS_LABEL = 'Report only';

export type FootprintSafeStatusLabel = (typeof FOOTPRINT_SAFE_STATUS_LABELS)[number];

export type FootprintInfoStatusLabel = (typeof FOOTPRINT_INFO_STATUS_LABELS)[number];

export type FootprintStatusLabel =
  FootprintSafeStatusLabel | FootprintInfoStatusLabel | typeof FOOTPRINT_REPORT_STATUS_LABEL;

export const FOOTPRINT_COPY = {
  indexTitle: 'Footprint',
  itemsReported: 'items reported',
  itemsUnit: 'items',
  refresh: 'Refresh',
  refreshing: 'Refreshing…',
  scanning: 'Scanning…',
  scannedJustNow: 'Scanned just now',
  rescannedNoChanges: 'Rescanned just now — no changes',
  scanFailed: 'Scan failed',
  scanHeading: 'Scanning your computer for Pocockpit footprint…',
  scanHint: 'App data, Sandboxes, Temp & agent scratch, and Repos in Project Directories.',
  emptyGroup: 'Nothing left in this group.',
  copy: 'Copy',
  copied: 'Copied',
  cleanSafeItems: 'Clean safe items',
  remove: 'Remove',
  confirmRemove: 'Confirm remove',
  cancel: 'Cancel',
  itemConfirm: 'Remove this item?',
  safeTagSuffix: 'safe',
  reportOnlyTag: 'report only',
  keptTag: 'kept',
  sizeDash: '—',
} as const;

export const FOOTPRINT_COPY_FEEDBACK_MS = 1400;

export const FOOTPRINT_SCAN_FAILED_ERROR = 'Couldn’t scan the Footprint.';

export const FOOTPRINT_CLEANUP_FAILED_ERROR = 'Couldn’t remove the item.';

export const FOOTPRINT_CLEANUP_REFUSED_ERROR = 'Removal refused — the item no longer qualifies.';

export function isFootprintGroupId(value: unknown): value is FootprintGroupId {
  return FOOTPRINT_GROUP_IDS.some((id) => id === value);
}

export function footprintGroupDefinition(id: FootprintGroupId): FootprintGroupDefinition {
  const definition = FOOTPRINT_GROUPS.find((entry) => entry.id === id);
  if (definition === undefined) {
    throw new Error(`Unknown Footprint group: ${id}`);
  }
  return definition;
}

export function formatFootprintSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  if (bytes >= 1e9) {
    return `${(bytes / 1e9).toFixed(1)} GB`;
  }
  if (bytes >= 1e6) {
    const megabytes = bytes / 1e6;
    return `${megabytes >= 100 ? megabytes.toFixed(0) : megabytes.toFixed(1)} MB`;
  }
  if (bytes >= 1e3) {
    return `${String(Math.round(bytes / 1e3))} KB`;
  }
  return `${String(Math.round(bytes))} B`;
}

export function footprintSizeLabel(bytes: number): string {
  return bytes > 0 ? formatFootprintSize(bytes) : FOOTPRINT_COPY.sizeDash;
}

function safeItemsUnit(count: number): string {
  return count === 1 ? 'safe item' : 'safe items';
}

export function footprintSafeCountLabel(count: number): string {
  return `${String(count)} ${safeItemsUnit(count)}`;
}

export function footprintGroupConfirmCopy(
  report: FootprintReport | null,
  group: FootprintGroupId,
): string {
  const stats = footprintGroupStats(report, group);
  return `Remove ${footprintSafeCountLabel(stats.safeCount)} (${formatFootprintSize(stats.safeBytes)})?`;
}

export interface FootprintItem {
  readonly id: string;
  readonly path: string;
  readonly meta: string;
  readonly size: number;
  readonly status: FootprintItemStatus;
  readonly statusLabel: FootprintStatusLabel;
  readonly command?: string;
}

export interface FootprintGroup {
  readonly id: FootprintGroupId;
  readonly title: string;
  readonly items: readonly FootprintItem[];
}

export interface FootprintReport {
  readonly scannedAt: string;
  readonly groups: readonly FootprintGroup[];
}

export type FootprintScanResult =
  | { readonly ok: true; readonly report: FootprintReport }
  | { readonly ok: false; readonly error: string };

export interface FootprintCleanupRequest {
  readonly ids: readonly string[];
}

export interface FootprintCleanupFailure {
  readonly id: string;
  readonly message: string;
}

export type FootprintCleanupResult =
  | {
      readonly ok: true;
      readonly removed: readonly string[];
      readonly freedBytes: number;
      readonly failed: readonly FootprintCleanupFailure[];
    }
  | { readonly ok: false; readonly error: string };

export function isFootprintStatusLabel(
  status: FootprintItemStatus,
  value: unknown,
): value is FootprintStatusLabel {
  if (status === 'report') {
    return value === FOOTPRINT_REPORT_STATUS_LABEL;
  }
  if (status === 'safe') {
    return FOOTPRINT_SAFE_STATUS_LABELS.some((label) => label === value);
  }
  return FOOTPRINT_INFO_STATUS_LABELS.some((label) => label === value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

export function parseFootprintItem(value: unknown): FootprintItem | null {
  if (!isRecord(value)) {
    return null;
  }
  const id = value['id'];
  const path = value['path'];
  const meta = value['meta'];
  const size = value['size'];
  const status = value['status'];
  const statusLabel = value['statusLabel'];
  if (
    !isNonEmptyString(id) ||
    !isNonEmptyString(path) ||
    !isNonEmptyString(meta) ||
    !isNonNegativeInteger(size) ||
    !FOOTPRINT_ITEM_STATUSES.some((entry) => entry === status) ||
    !isFootprintStatusLabel(status as FootprintItemStatus, statusLabel)
  ) {
    return null;
  }
  const rawCommand = value['command'];
  let command: string | undefined;
  if (rawCommand !== undefined) {
    if (!isNonEmptyString(rawCommand) || status !== 'report') {
      return null;
    }
    command = rawCommand;
  }
  return {
    id,
    path,
    meta,
    size,
    status: status as FootprintItemStatus,
    statusLabel,
    ...(command !== undefined ? { command } : {}),
  };
}

function parseFootprintGroup(value: unknown): FootprintGroup | null {
  if (!isRecord(value)) {
    return null;
  }
  const id = value['id'];
  const title = value['title'];
  const rawItems = value['items'];
  if (!isFootprintGroupId(id) || title !== footprintGroupDefinition(id).title) {
    return null;
  }
  if (!Array.isArray(rawItems)) {
    return null;
  }
  const items: FootprintItem[] = [];
  for (const entry of rawItems) {
    const item = parseFootprintItem(entry);
    if (item === null) {
      return null;
    }
    items.push(item);
  }
  return { id, title, items };
}

export function parseFootprintReport(value: unknown): FootprintReport | null {
  if (!isRecord(value)) {
    return null;
  }
  const scannedAt = value['scannedAt'];
  const rawGroups = value['groups'];
  if (
    !isNonEmptyString(scannedAt) ||
    !Array.isArray(rawGroups) ||
    rawGroups.length !== FOOTPRINT_GROUPS.length
  ) {
    return null;
  }
  const groups: FootprintGroup[] = [];
  const itemIds = new Set<string>();
  for (let index = 0; index < FOOTPRINT_GROUPS.length; index += 1) {
    const group = parseFootprintGroup(rawGroups[index]);
    const expected = FOOTPRINT_GROUPS[index];
    if (expected === undefined || group?.id !== expected.id) {
      return null;
    }
    for (const item of group.items) {
      if (itemIds.has(item.id)) {
        return null;
      }
      itemIds.add(item.id);
    }
    groups.push(group);
  }
  return { scannedAt, groups };
}

export function parseFootprintScanResult(value: unknown): FootprintScanResult | null {
  if (!isRecord(value)) {
    return null;
  }
  if (value['ok'] === true) {
    const report = parseFootprintReport(value['report']);
    return report === null ? null : { ok: true, report };
  }
  if (value['ok'] === false) {
    const error = value['error'];
    return isNonEmptyString(error) ? { ok: false, error } : null;
  }
  return null;
}

export function parseFootprintCleanupRequest(value: unknown): FootprintCleanupRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const rawIds = value['ids'];
  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    return null;
  }
  const ids: string[] = [];
  for (const entry of rawIds) {
    if (!isNonEmptyString(entry)) {
      return null;
    }
    ids.push(entry);
  }
  return { ids };
}

export function parseFootprintCleanupResult(value: unknown): FootprintCleanupResult | null {
  if (!isRecord(value)) {
    return null;
  }
  if (value['ok'] === true) {
    const rawRemoved = value['removed'];
    const freedBytes = value['freedBytes'];
    const rawFailed = value['failed'];
    if (
      !Array.isArray(rawRemoved) ||
      !isNonNegativeInteger(freedBytes) ||
      !Array.isArray(rawFailed)
    ) {
      return null;
    }
    const removed: string[] = [];
    for (const entry of rawRemoved) {
      if (!isNonEmptyString(entry)) {
        return null;
      }
      removed.push(entry);
    }
    const failed: FootprintCleanupFailure[] = [];
    for (const entry of rawFailed) {
      if (!isRecord(entry)) {
        return null;
      }
      const id = entry['id'];
      const message = entry['message'];
      if (!isNonEmptyString(id) || !isNonEmptyString(message)) {
        return null;
      }
      failed.push({ id, message });
    }
    return { ok: true, removed, freedBytes, failed };
  }
  if (value['ok'] === false) {
    const error = value['error'];
    return isNonEmptyString(error) ? { ok: false, error } : null;
  }
  return null;
}

export interface FootprintGroupStats {
  readonly count: number;
  readonly bytes: number;
  readonly safeCount: number;
  readonly safeBytes: number;
  readonly reportBytes: number;
}

export interface FootprintTotals {
  readonly count: number;
  readonly bytes: number;
  readonly safeCount: number;
  readonly safeBytes: number;
  readonly reportBytes: number;
}

export function footprintItemsForGroup(
  report: FootprintReport | null,
  group: FootprintGroupId,
): readonly FootprintItem[] {
  if (report === null) {
    return [];
  }
  return report.groups.find((entry) => entry.id === group)?.items ?? [];
}

function totalsFor(items: readonly FootprintItem[]): FootprintTotals {
  let bytes = 0;
  let safeCount = 0;
  let safeBytes = 0;
  let reportBytes = 0;
  for (const item of items) {
    bytes += item.size;
    if (item.status === 'safe') {
      safeCount += 1;
      safeBytes += item.size;
    } else if (item.status === 'report') {
      reportBytes += item.size;
    }
  }
  return { count: items.length, bytes, safeCount, safeBytes, reportBytes };
}

export function footprintGroupStats(
  report: FootprintReport | null,
  group: FootprintGroupId,
): FootprintGroupStats {
  return totalsFor(footprintItemsForGroup(report, group));
}

export function footprintReportTotals(report: FootprintReport | null): FootprintTotals {
  if (report === null) {
    return totalsFor([]);
  }
  return totalsFor(report.groups.flatMap((group) => group.items));
}

export interface FootprintPendingItemConfirm {
  readonly kind: 'item';
  readonly id: string;
}

export interface FootprintPendingGroupConfirm {
  readonly kind: 'group';
  readonly group: FootprintGroupId;
}

export type FootprintPendingConfirm = FootprintPendingItemConfirm | FootprintPendingGroupConfirm;

export interface FootprintResultLine {
  readonly text: string;
  readonly error: boolean;
}

export interface FootprintCleanupInFlight {
  readonly request: FootprintCleanupRequest;
  readonly group: FootprintGroupId;
  readonly itemId: string | null;
}

export interface FootprintUiState {
  readonly activeTab: SettingsTabId;
  readonly selectedGroup: FootprintGroupId;
  readonly report: FootprintReport | null;
  readonly scanStarted: boolean;
  readonly scanning: boolean;
  readonly scanStatus: string | null;
  readonly scanError: string | null;
  readonly copiedItemId: string | null;
  readonly results: Readonly<Partial<Record<FootprintGroupId, FootprintResultLine>>>;
  readonly pendingConfirm: FootprintPendingConfirm | null;
  readonly pendingCleanup: FootprintCleanupRequest | null;
  readonly cleanup: FootprintCleanupInFlight | null;
}

export function initialFootprintState(): FootprintUiState {
  return {
    activeTab: DEFAULT_SETTINGS_TAB,
    selectedGroup: DEFAULT_FOOTPRINT_GROUP,
    report: null,
    scanStarted: false,
    scanning: false,
    scanStatus: null,
    scanError: null,
    copiedItemId: null,
    results: {},
    pendingConfirm: null,
    pendingCleanup: null,
    cleanup: null,
  };
}

interface FootprintActionSelectTab {
  readonly type: 'select-tab';
  readonly tab: SettingsTabId;
}

interface FootprintActionSelectGroup {
  readonly type: 'select-group';
  readonly group: FootprintGroupId;
}

interface FootprintActionRequestItemConfirm {
  readonly type: 'request-item-confirm';
  readonly id: string;
}

interface FootprintActionRequestGroupConfirm {
  readonly type: 'request-group-confirm';
  readonly group: FootprintGroupId;
}

interface FootprintActionCancelConfirm {
  readonly type: 'cancel-confirm';
}

interface FootprintActionCleanupStarted {
  readonly type: 'cleanup-started';
}

interface FootprintActionRefreshRequested {
  readonly type: 'refresh-requested';
}

interface FootprintActionScanSucceeded {
  readonly type: 'scan-succeeded';
  readonly report: FootprintReport;
}

interface FootprintActionScanFailed {
  readonly type: 'scan-failed';
  readonly error: string;
}

interface FootprintActionCopyCommand {
  readonly type: 'copy-command';
  readonly itemId: string;
}

interface FootprintActionClearCopied {
  readonly type: 'clear-copied';
}

interface FootprintActionCleanupCompleted {
  readonly type: 'cleanup-completed';
  readonly group: FootprintGroupId;
  readonly result: FootprintCleanupResult;
}

type FootprintAction =
  | FootprintActionSelectTab
  | FootprintActionSelectGroup
  | FootprintActionRequestItemConfirm
  | FootprintActionRequestGroupConfirm
  | FootprintActionCancelConfirm
  | FootprintActionCleanupStarted
  | FootprintActionRefreshRequested
  | FootprintActionScanSucceeded
  | FootprintActionScanFailed
  | FootprintActionCopyCommand
  | FootprintActionClearCopied
  | FootprintActionCleanupCompleted;

function reportItem(
  report: FootprintReport | null,
  itemId: string,
): { readonly item: FootprintItem; readonly group: FootprintGroupId } | null {
  if (report === null) {
    return null;
  }
  for (const group of report.groups) {
    const item = group.items.find((entry) => entry.id === itemId);
    if (item !== undefined) {
      return { item, group: group.id };
    }
  }
  return null;
}

function sameItem(left: FootprintItem, right: FootprintItem): boolean {
  return (
    left.id === right.id &&
    left.path === right.path &&
    left.meta === right.meta &&
    left.size === right.size &&
    left.status === right.status &&
    left.statusLabel === right.statusLabel &&
    left.command === right.command
  );
}

function sameReport(left: FootprintReport, right: FootprintReport): boolean {
  if (left.groups.length !== right.groups.length) {
    return false;
  }
  return left.groups.every((group, groupIndex) => {
    const other = right.groups[groupIndex];
    if (other === undefined) {
      return false;
    }
    if (group.id !== other.id || group.items.length !== other.items.length) {
      return false;
    }
    return group.items.every((item, itemIndex) => {
      const otherItem = other.items[itemIndex];
      return otherItem !== undefined && sameItem(item, otherItem);
    });
  });
}

function pruneReport(
  report: FootprintReport | null,
  removedIds: ReadonlySet<string>,
): FootprintReport | null {
  if (report === null || removedIds.size === 0) {
    return report;
  }
  return {
    scannedAt: report.scannedAt,
    groups: report.groups.map((group) => ({
      ...group,
      items: group.items.filter((item) => !removedIds.has(item.id)),
    })),
  };
}

function cleanupFailureText(failed: readonly FootprintCleanupFailure[]): string {
  const messages = [...new Set(failed.map((entry) => entry.message))];
  const subject = failed.length === 1 ? '1 item' : `${String(failed.length)} items`;
  return `${subject} could not be removed: ${messages.join(' ')}`;
}

function withFootprintResult(
  state: FootprintUiState,
  group: FootprintGroupId,
  text: string,
  error: boolean,
): FootprintUiState['results'] {
  return { ...state.results, [group]: { text, error } };
}

function clearConfirm(state: FootprintUiState): FootprintUiState {
  if (state.pendingConfirm === null && state.pendingCleanup === null) {
    return state;
  }
  return { ...state, pendingConfirm: null, pendingCleanup: null };
}

export function footprintReduce(
  state: FootprintUiState,
  action: FootprintAction,
): FootprintUiState {
  switch (action.type) {
    case 'select-tab': {
      if (!isSettingsTabId(action.tab)) {
        return state;
      }
      const startScan = action.tab === 'footprint' && !state.scanStarted && !state.scanning;
      return {
        ...state,
        activeTab: action.tab,
        scanning: startScan ? true : state.scanning,
        scanStarted: startScan ? true : state.scanStarted,
        pendingConfirm: null,
        pendingCleanup: null,
      };
    }
    case 'select-group': {
      if (!isFootprintGroupId(action.group)) {
        return state;
      }
      return {
        ...state,
        selectedGroup: action.group,
        pendingConfirm: null,
        pendingCleanup: null,
      };
    }
    case 'request-item-confirm': {
      if (state.cleanup !== null) {
        return state;
      }
      const found = reportItem(state.report, action.id);
      if (found === null) {
        return state;
      }
      if (found.item.status !== 'safe') {
        return state;
      }
      const pendingCleanup = parseFootprintCleanupRequest({ ids: [action.id] });
      if (pendingCleanup === null) {
        return state;
      }
      return {
        ...state,
        pendingConfirm: { kind: 'item', id: action.id },
        pendingCleanup,
      };
    }
    case 'request-group-confirm': {
      if (state.cleanup !== null) {
        return state;
      }
      const safeIds = footprintItemsForGroup(state.report, action.group)
        .filter((item) => item.status === 'safe')
        .map((item) => item.id);
      if (safeIds.length === 0) {
        return state;
      }
      const pendingCleanup = parseFootprintCleanupRequest({ ids: safeIds });
      if (pendingCleanup === null) {
        return state;
      }
      return {
        ...state,
        pendingConfirm: { kind: 'group', group: action.group },
        pendingCleanup,
      };
    }
    case 'cancel-confirm':
      return clearConfirm(state);
    case 'cleanup-started': {
      if (state.pendingCleanup === null || state.pendingConfirm === null) {
        return state;
      }
      const itemId = state.pendingConfirm.kind === 'item' ? state.pendingConfirm.id : null;
      const group =
        state.pendingConfirm.kind === 'item'
          ? (reportItem(state.report, state.pendingConfirm.id)?.group ?? state.selectedGroup)
          : state.pendingConfirm.group;
      return {
        ...state,
        pendingConfirm: null,
        pendingCleanup: null,
        cleanup: { request: state.pendingCleanup, group, itemId },
      };
    }
    case 'refresh-requested': {
      if (state.scanning) {
        return state;
      }
      return {
        ...state,
        scanning: true,
        scanStarted: true,
        scanError: null,
        pendingConfirm: null,
        pendingCleanup: null,
      };
    }
    case 'scan-succeeded': {
      const parsed = parseFootprintReport(action.report);
      if (parsed === null) {
        return state;
      }
      const unchanged = state.report !== null && sameReport(state.report, parsed);
      return {
        ...state,
        report: parsed,
        scanning: false,
        scanStarted: true,
        scanError: null,
        scanStatus: unchanged ? FOOTPRINT_COPY.rescannedNoChanges : FOOTPRINT_COPY.scannedJustNow,
        copiedItemId:
          state.copiedItemId !== null && reportItem(parsed, state.copiedItemId) === null
            ? null
            : state.copiedItemId,
      };
    }
    case 'scan-failed': {
      if (!isNonEmptyString(action.error)) {
        return state;
      }
      return {
        ...state,
        scanning: false,
        scanStarted: true,
        scanError: action.error,
      };
    }
    case 'copy-command': {
      const found = reportItem(state.report, action.itemId);
      if (found === null) {
        return state;
      }
      if (found.item.command === undefined) {
        return state;
      }
      return { ...state, copiedItemId: action.itemId };
    }
    case 'clear-copied':
      return state.copiedItemId === null ? state : { ...state, copiedItemId: null };
    case 'cleanup-completed': {
      const parsed = parseFootprintCleanupResult(action.result);
      if (parsed === null) {
        return state;
      }
      const group = state.cleanup?.group ?? action.group;
      const pendingItemId =
        state.cleanup?.itemId ??
        (state.pendingConfirm?.kind === 'item' ? state.pendingConfirm.id : null);
      const cleared: FootprintUiState = {
        ...clearConfirm(state),
        cleanup: null,
      };
      if (!parsed.ok) {
        return {
          ...cleared,
          results: withFootprintResult(cleared, group, parsed.error, true),
        };
      }
      const removedIds = new Set(parsed.removed);
      const itemResult = pendingItemId !== null ? reportItem(state.report, pendingItemId) : null;
      const removedText =
        itemResult !== null
          ? `Removed ${itemResult.item.path} — freed ${formatFootprintSize(parsed.freedBytes)}`
          : `Removed ${footprintSafeCountLabel(parsed.removed.length)} — freed ${formatFootprintSize(parsed.freedBytes)}`;
      const message =
        parsed.failed.length > 0
          ? `${removedText}; ${cleanupFailureText(parsed.failed)}`
          : removedText;
      return {
        ...cleared,
        report: pruneReport(state.report, removedIds),
        results: withFootprintResult(cleared, group, message, parsed.failed.length > 0),
        copiedItemId:
          state.copiedItemId !== null && removedIds.has(state.copiedItemId)
            ? null
            : state.copiedItemId,
      };
    }
  }
}

export function footprintScanStatusText(state: FootprintUiState): string {
  if (state.scanning) {
    return state.report !== null ? FOOTPRINT_COPY.refreshing : FOOTPRINT_COPY.scanning;
  }
  if (state.scanError !== null) {
    return FOOTPRINT_COPY.scanFailed;
  }
  return state.scanStatus ?? FOOTPRINT_COPY.scanning;
}

export function footprintRefreshLabel(state: FootprintUiState): string {
  if (!state.scanning) {
    return FOOTPRINT_COPY.refresh;
  }
  return state.report !== null ? FOOTPRINT_COPY.refreshing : FOOTPRINT_COPY.scanning;
}

export function footprintIsRefreshing(state: FootprintUiState): boolean {
  return state.scanning && state.report !== null;
}

export function footprintCopyLabel(state: FootprintUiState, itemId: string): string {
  return state.copiedItemId === itemId ? FOOTPRINT_COPY.copied : FOOTPRINT_COPY.copy;
}
