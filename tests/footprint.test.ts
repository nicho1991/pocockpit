import { describe, expect, it } from 'vitest';

import {
  DEFAULT_FOOTPRINT_GROUP,
  FOOTPRINT_CLEANUP_REFUSED_ERROR,
  FOOTPRINT_COPY,
  FOOTPRINT_GROUPS,
  FOOTPRINT_ITEM_STATUSES,
  FOOTPRINT_SAFE_STATUS_LABELS,
  FOOTPRINT_INFO_STATUS_LABELS,
  footprintCopyLabel,
  footprintGroupConfirmCopy,
  footprintGroupDefinition,
  footprintGroupStats,
  footprintIsRefreshing,
  footprintItemsForGroup,
  footprintReduce,
  footprintRefreshLabel,
  footprintReportTotals,
  footprintSafeCountLabel,
  footprintSafeItemsCountLabel,
  footprintScanStatusText,
  footprintSizeLabel,
  formatFootprintSize,
  initialFootprintState,
  parseFootprintCleanupRequest,
  parseFootprintCleanupResult,
  parseFootprintItem,
  parseFootprintReport,
  parseFootprintScanResult,
} from '../src/shared/footprint';
import type {
  FootprintCleanupResult,
  FootprintItem,
  FootprintReport,
  FootprintUiState,
} from '../src/shared/footprint';

function sampleItem(overrides: Partial<FootprintItem> = {}): FootprintItem {
  return {
    id: 'safe-one',
    path: '/tmp/pocockpit-agent-one',
    meta: 'Stale — not referenced by any Running Session',
    size: 1024,
    status: 'safe',
    statusLabel: 'Stale',
    ...overrides,
  };
}

function sampleReport(): FootprintReport {
  return {
    scannedAt: '2026-01-02T03:04:05.000Z',
    groups: [
      { id: 'app-data', title: 'App data', items: [] },
      {
        id: 'sandboxes',
        title: 'Sandboxes',
        items: [
          sampleItem(),
          sampleItem({
            id: 'report-one',
            path: 'localhost/kde-sandbox:43',
            meta: 'Podman image — sandbox storage',
            size: 2_000_000_000,
            status: 'report',
            statusLabel: 'Report only',
            command: 'podman rmi localhost/kde-sandbox:43',
          }),
          sampleItem({
            id: 'info-one',
            path: '~/.cache/kde-sandbox/live-one',
            meta: 'Live Sandbox — outbox kept',
            size: 4096,
            status: 'info',
            statusLabel: 'Live',
          }),
        ],
      },
      { id: 'temp', title: 'Temp & agent scratch', items: [] },
      { id: 'repos', title: 'Repos', items: [] },
    ],
  };
}

describe('Footprint contract constants', () => {
  it('defines the four groups in settled order with titles and blurbs', () => {
    expect(FOOTPRINT_GROUPS.map((group) => group.id)).toEqual([
      'app-data',
      'sandboxes',
      'temp',
      'repos',
    ]);
    expect(FOOTPRINT_GROUPS.map((group) => group.title)).toEqual([
      'App data',
      'Sandboxes',
      'Temp & agent scratch',
      'Repos',
    ]);
    expect(FOOTPRINT_GROUPS.every((group) => group.blurb.length > 0)).toBe(true);
    expect(DEFAULT_FOOTPRINT_GROUP).toBe('sandboxes');
    expect(footprintGroupDefinition('sandboxes').title).toBe('Sandboxes');
    expect(() => footprintGroupDefinition('bogus' as never)).toThrow(
      'Unknown Footprint group: bogus',
    );
  });

  it('lists item statuses and rendered status label sets', () => {
    expect(FOOTPRINT_ITEM_STATUSES).toEqual(['safe', 'report', 'info']);
    expect(FOOTPRINT_SAFE_STATUS_LABELS).toEqual(['Orphan', 'Stale', 'Merged']);
    expect(FOOTPRINT_INFO_STATUS_LABELS).toEqual(['App-owned', 'Live', 'Kept', 'Clean']);
    expect(FOOTPRINT_COPY).toMatchObject({
      refresh: 'Refresh',
      refreshing: 'Refreshing…',
      scanning: 'Scanning…',
      scannedJustNow: 'Scanned just now',
      rescannedNoChanges: 'Rescanned just now — no changes',
      copy: 'Copy',
      copied: 'Copied',
      cleanSafeItems: 'Clean safe items',
      remove: 'Remove',
      confirmRemove: 'Confirm remove',
      cancel: 'Cancel',
      itemConfirm: 'Remove this item?',
      emptyGroup: 'Nothing left in this group.',
    });
  });

  it('formats sizes and zero-size labels', () => {
    expect(formatFootprintSize(0)).toBe('0 B');
    expect(formatFootprintSize(512)).toBe('512 B');
    expect(formatFootprintSize(2000)).toBe('2 KB');
    expect(formatFootprintSize(1_500_000)).toBe('1.5 MB');
    expect(formatFootprintSize(150_000_000)).toBe('150 MB');
    expect(formatFootprintSize(1_500_000_000)).toBe('1.5 GB');
    expect(footprintSizeLabel(0)).toBe('—');
    expect(footprintSizeLabel(1024 * 1024)).toBe('1.0 MB');
  });
});

describe('Footprint report for App data and Temp & agent scratch', () => {
  it('parses the new groups and includes them in stats, totals and copy state', () => {
    const report: FootprintReport = {
      scannedAt: '2026-01-02T03:04:05.000Z',
      groups: [
        {
          id: 'app-data',
          title: 'App data',
          items: [
            sampleItem({
              id: 'app-config',
              path: '~/.config/pocockpit',
              meta: 'App config and state directory',
              size: 428,
              status: 'info',
              statusLabel: 'App-owned',
            }),
            sampleItem({
              id: 'state-json',
              path: '~/.config/pocockpit/state.json',
              meta: '112 Sessions (81 archived) kept indefinitely',
              size: 400,
              status: 'info',
              statusLabel: 'App-owned',
            }),
            sampleItem({
              id: 'pi-sessions',
              path: '~/.pi/agent/sessions',
              meta: 'Pi terminal transcripts — never pruned',
              size: 1000,
              status: 'report',
              statusLabel: 'Report only',
              command: `rm -r '/home/tester/.pi/agent/sessions'`,
            }),
          ],
        },
        { id: 'sandboxes', title: 'Sandboxes', items: [] },
        {
          id: 'temp',
          title: 'Temp & agent scratch',
          items: [
            sampleItem({
              id: 'tmp-agent-live',
              path: '/tmp/pocockpit-agent-live',
              meta: 'Live — referenced by a Running Session',
              size: 100,
              status: 'info',
              statusLabel: 'Live',
            }),
            sampleItem({
              id: 'tmp-agent-stale',
              path: '/tmp/pocockpit-agent-stale',
              meta: 'Stale — not referenced by any Running Session',
              size: 300,
              status: 'safe',
              statusLabel: 'Stale',
            }),
            sampleItem({
              id: 'tmp-subagents',
              path: '/tmp/pi-subagents-uid-1000',
              meta: 'Subagent runs',
              size: 200,
              status: 'report',
              statusLabel: 'Report only',
              command: `rm -rf '/tmp/pi-subagents-uid-1000'`,
            }),
          ],
        },
        { id: 'repos', title: 'Repos', items: [] },
      ],
    };

    expect(parseFootprintReport(report)).toEqual(report);
    expect(footprintGroupStats(report, 'app-data')).toEqual({
      count: 3,
      bytes: 1828,
      safeCount: 0,
      safeBytes: 0,
      reportBytes: 1000,
    });
    expect(footprintGroupStats(report, 'temp')).toEqual({
      count: 3,
      bytes: 600,
      safeCount: 1,
      safeBytes: 300,
      reportBytes: 200,
    });
    expect(footprintReportTotals(report)).toEqual({
      count: 6,
      bytes: 2428,
      safeCount: 1,
      safeBytes: 300,
      reportBytes: 1200,
    });

    const scanned = footprintReduce(
      footprintReduce(initialFootprintState(), { type: 'select-tab', tab: 'footprint' }),
      { type: 'scan-succeeded', report },
    );
    expect(
      footprintReduce(scanned, { type: 'copy-command', itemId: 'pi-sessions' }).copiedItemId,
    ).toBe('pi-sessions');
    expect(
      footprintReduce(scanned, { type: 'copy-command', itemId: 'tmp-subagents' }).copiedItemId,
    ).toBe('tmp-subagents');
    expect(footprintCopyLabel(scanned, 'pi-sessions')).toBe('Copy');
    expect(
      footprintCopyLabel(
        footprintReduce(scanned, { type: 'copy-command', itemId: 'pi-sessions' }),
        'pi-sessions',
      ),
    ).toBe('Copied');
    expect(
      footprintReduce(scanned, { type: 'request-group-confirm', group: 'temp' }).pendingCleanup,
    ).toEqual({ ids: ['tmp-agent-stale'] });
    expect(
      footprintReduce(scanned, { type: 'request-group-confirm', group: 'app-data' }).pendingConfirm,
    ).toBeNull();
  });

  it('accepts the App-owned Speech Model rows without making them cleanup candidates', () => {
    const report: FootprintReport = {
      scannedAt: '2026-01-02T03:04:05.000Z',
      groups: [
        {
          id: 'app-data',
          title: 'App data',
          items: [
            sampleItem({
              id: 'speech-model-dir',
              path: '~/.config/pocockpit/whisper',
              meta: 'App-owned · model folder',
              size: 20,
              status: 'info',
              statusLabel: 'App-owned',
            }),
            sampleItem({
              id: 'speech-model-file',
              path: '~/.config/pocockpit/whisper/ggml-base.en.bin',
              meta: 'Speech Model · base.en · App-owned',
              size: 1000,
              status: 'info',
              statusLabel: 'App-owned',
            }),
          ],
        },
        { id: 'sandboxes', title: 'Sandboxes', items: [] },
        { id: 'temp', title: 'Temp & agent scratch', items: [] },
        { id: 'repos', title: 'Repos', items: [] },
      ],
    };

    expect(parseFootprintReport(report)).toEqual(report);
    expect(footprintGroupStats(report, 'app-data')).toEqual({
      count: 2,
      bytes: 1020,
      safeCount: 0,
      safeBytes: 0,
      reportBytes: 0,
    });
    const scanned = footprintReduce(
      footprintReduce(initialFootprintState(), { type: 'select-tab', tab: 'footprint' }),
      { type: 'scan-succeeded', report },
    );
    expect(
      footprintReduce(scanned, { type: 'request-group-confirm', group: 'app-data' }).pendingCleanup,
    ).toBeNull();
    expect(
      footprintReduce(scanned, { type: 'request-group-confirm', group: 'app-data' }).pendingConfirm,
    ).toBeNull();
    expect(report.groups[0]?.items.every((item) => item.command === undefined)).toBe(true);
  });
});

describe('Footprint report validators', () => {
  it('parses a valid report and scan results', () => {
    const report = sampleReport();
    expect(parseFootprintReport(report)).toEqual(report);
    expect(parseFootprintScanResult({ ok: true, report })).toEqual({ ok: true, report });
    expect(parseFootprintScanResult({ ok: false, error: 'boom' })).toEqual({
      ok: false,
      error: 'boom',
    });
  });

  it('validates individual items and rejects malformed ones', () => {
    expect(parseFootprintItem(sampleItem())).toEqual(sampleItem());
    expect(parseFootprintItem(sampleReport().groups[1]?.items[1])).toEqual(
      sampleReport().groups[1]?.items[1],
    );
    expect(parseFootprintItem(sampleReport().groups[1]?.items[2])).toEqual(
      sampleReport().groups[1]?.items[2],
    );
    for (const value of [
      null,
      undefined,
      [],
      {},
      { ...sampleItem(), id: '' },
      { ...sampleItem(), path: '' },
      { ...sampleItem(), meta: '' },
      { ...sampleItem(), size: -1 },
      { ...sampleItem(), size: 1.5 },
      { ...sampleItem(), size: '1024' },
      { ...sampleItem(), status: 'orphan' },
      { ...sampleItem(), statusLabel: 'Live' },
      { ...sampleItem(), status: 'info', statusLabel: 'Report only' },
      { ...sampleItem(), status: 'report', statusLabel: 'Orphan' },
      { ...sampleItem(), command: 'rm -rf /tmp/x' },
      { ...sampleItem(), status: 'report', statusLabel: 'Report only', command: '' },
    ]) {
      expect(parseFootprintItem(value)).toBeNull();
    }
  });

  it('rejects malformed reports and scan results', () => {
    const report = sampleReport();
    expect(parseFootprintReport(null)).toBeNull();
    expect(parseFootprintReport({ ...report, scannedAt: '' })).toBeNull();
    expect(parseFootprintReport({ ...report, groups: report.groups.slice(0, 3) })).toBeNull();
    expect(
      parseFootprintReport({
        ...report,
        groups: report.groups.map((group, index) =>
          index === 0 ? { ...group, title: 'Wrong' } : group,
        ),
      }),
    ).toBeNull();
    expect(
      parseFootprintReport({
        ...report,
        groups: report.groups.map((group, index) =>
          index === 2 ? { ...group, items: [sampleItem()] } : group,
        ),
      }),
    ).toBeNull();
    expect(
      parseFootprintReport({
        ...report,
        groups: [report.groups[1], report.groups[0], report.groups[2], report.groups[3]],
      }),
    ).toBeNull();
    expect(parseFootprintScanResult(null)).toBeNull();
    expect(parseFootprintScanResult({ ok: true, report: { groups: [] } })).toBeNull();
    expect(parseFootprintScanResult({ ok: false, error: '' })).toBeNull();
    expect(parseFootprintScanResult({ ok: false })).toBeNull();
  });

  it('validates cleanup requests and results', () => {
    expect(parseFootprintCleanupRequest({ ids: ['a', 'b'] })).toEqual({ ids: ['a', 'b'] });
    for (const value of [null, {}, { ids: [] }, { ids: [''] }, { ids: [7] }]) {
      expect(parseFootprintCleanupRequest(value)).toBeNull();
    }
    expect(
      parseFootprintCleanupResult({ ok: true, removed: ['a'], freedBytes: 1024, failed: [] }),
    ).toEqual({ ok: true, removed: ['a'], freedBytes: 1024, failed: [] });
    expect(
      parseFootprintCleanupResult({
        ok: true,
        removed: ['a'],
        freedBytes: 1024,
        failed: [{ id: 'b', message: 'Removal refused — the item no longer qualifies.' }],
      }),
    ).toEqual({
      ok: true,
      removed: ['a'],
      freedBytes: 1024,
      failed: [{ id: 'b', message: 'Removal refused — the item no longer qualifies.' }],
    });
    expect(parseFootprintCleanupResult({ ok: false, error: 'nope' })).toEqual({
      ok: false,
      error: 'nope',
    });
    for (const value of [
      null,
      {},
      { ok: true, removed: 'a', freedBytes: 1, failed: [] },
      { ok: true, removed: [''], freedBytes: 1, failed: [] },
      { ok: true, removed: ['a'], freedBytes: -1, failed: [] },
      { ok: true, removed: ['a'], failed: [] },
      { ok: true, removed: ['a'], freedBytes: 1 },
      { ok: true, removed: ['a'], freedBytes: 1, failed: 'b' },
      { ok: true, removed: ['a'], freedBytes: 1, failed: [null] },
      { ok: true, removed: ['a'], freedBytes: 1, failed: [{ id: '', message: 'x' }] },
      { ok: true, removed: ['a'], freedBytes: 1, failed: [{ id: 'b', message: '' }] },
      { ok: true, removed: ['a'], freedBytes: 1, failed: [{ id: 'b' }] },
      { ok: true, removed: ['a'], freedBytes: 1, failed: [{ message: 'x' }] },
      { ok: false, error: '' },
      { ok: false },
    ]) {
      expect(parseFootprintCleanupResult(value)).toBeNull();
    }
  });
});

describe('Footprint page-state transitions', () => {
  it('starts on General with Sandboxes selected and no results', () => {
    const state = initialFootprintState();
    expect(state).toEqual({
      activeTab: 'general',
      selectedGroup: 'sandboxes',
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
    });
    expect(footprintScanStatusText(state)).toBe('Scanning…');
    expect(footprintRefreshLabel(state)).toBe('Refresh');
    expect(footprintIsRefreshing(state)).toBe(false);
  });

  it('starts the initial scan only on the first Footprint tab selection', () => {
    const selected = footprintReduce(initialFootprintState(), {
      type: 'select-tab',
      tab: 'footprint',
    });
    expect(selected.activeTab).toBe('footprint');
    expect(selected.scanStarted).toBe(true);
    expect(selected.scanning).toBe(true);
    expect(footprintRefreshLabel(selected)).toBe('Scanning…');
    expect(footprintScanStatusText(selected)).toBe('Scanning…');

    const away = footprintReduce(selected, { type: 'select-tab', tab: 'appearance' });
    expect(away.scanning).toBe(true);
    const back = footprintReduce(away, { type: 'select-tab', tab: 'footprint' });
    expect(back.scanning).toBe(true);
    expect(back.scanStarted).toBe(true);
  });

  it('records the first scan and recognizes a refresh with no changes', () => {
    const report = sampleReport();
    const scanning = footprintReduce(
      footprintReduce(initialFootprintState(), { type: 'select-tab', tab: 'footprint' }),
      { type: 'scan-succeeded', report },
    );
    expect(scanning.scanning).toBe(false);
    expect(scanning.scanStatus).toBe('Scanned just now');
    expect(scanning.report).toEqual(report);
    expect(footprintScanStatusText(scanning)).toBe('Scanned just now');

    const refreshing = footprintReduce(scanning, { type: 'refresh-requested' });
    expect(refreshing.scanning).toBe(true);
    expect(refreshing.report).toEqual(report);
    expect(footprintIsRefreshing(refreshing)).toBe(true);
    expect(footprintRefreshLabel(refreshing)).toBe('Refreshing…');
    expect(footprintScanStatusText(refreshing)).toBe('Refreshing…');
    expect(footprintReduce(refreshing, { type: 'refresh-requested' })).toBe(refreshing);

    const unchanged = footprintReduce(refreshing, {
      type: 'scan-succeeded',
      report: { ...report, scannedAt: '2026-01-02T03:05:00.000Z' },
    });
    expect(unchanged.scanStatus).toBe('Rescanned just now — no changes');
    expect(unchanged.scanning).toBe(false);
    expect(footprintIsRefreshing(unchanged)).toBe(false);

    const changedReport: FootprintReport = {
      ...report,
      groups: report.groups.map((group) =>
        group.id === 'sandboxes' ? { ...group, items: group.items.slice(0, 1) } : group,
      ),
    };
    const changed = footprintReduce(footprintReduce(unchanged, { type: 'refresh-requested' }), {
      type: 'scan-succeeded',
      report: changedReport,
    });
    expect(changed.scanStatus).toBe('Scanned just now');
    expect(changed.report?.groups[1]?.items).toHaveLength(1);
  });

  it('handles scan failures gracefully and ignores malformed results', () => {
    const scanning = footprintReduce(
      footprintReduce(initialFootprintState(), { type: 'select-tab', tab: 'footprint' }),
      { type: 'scan-failed', error: 'Could not scan.' },
    );
    expect(scanning.scanning).toBe(false);
    expect(scanning.scanError).toBe('Could not scan.');
    expect(scanning.scanStarted).toBe(true);
    expect(footprintScanStatusText(scanning)).toBe('Scan failed');

    const unchanged = footprintReduce(scanning, { type: 'scan-failed', error: '' });
    expect(unchanged).toBe(scanning);
    expect(
      footprintReduce(scanning, { type: 'scan-succeeded', report: { groups: [] } as never }),
    ).toBe(scanning);
  });

  it('selects groups, clears confirmations and keeps scan results across tabs', () => {
    const report = sampleReport();
    const scanned = footprintReduce(
      footprintReduce(initialFootprintState(), { type: 'select-tab', tab: 'footprint' }),
      { type: 'scan-succeeded', report },
    );
    const confirming = footprintReduce(scanned, {
      type: 'request-item-confirm',
      id: 'safe-one',
    });
    expect(confirming.pendingConfirm).toEqual({ kind: 'item', id: 'safe-one' });
    expect(confirming.pendingCleanup).toEqual({ ids: ['safe-one'] });

    const group = footprintReduce(confirming, { type: 'select-group', group: 'repos' });
    expect(group.selectedGroup).toBe('repos');
    expect(group.pendingConfirm).toBeNull();
    expect(group.pendingCleanup).toBeNull();
    expect(group.report).toEqual(report);
    expect(footprintReduce(group, { type: 'select-group', group: 'bogus' as never })).toBe(group);

    const tabAway = footprintReduce(
      footprintReduce(scanned, { type: 'request-item-confirm', id: 'safe-one' }),
      { type: 'select-tab', tab: 'skills' },
    );
    expect(tabAway.activeTab).toBe('skills');
    expect(tabAway.pendingConfirm).toBeNull();
    expect(tabAway.report).toEqual(report);
    expect(tabAway.selectedGroup).toBe('sandboxes');
    expect(tabAway.scanning).toBe(false);
    expect(footprintReduce(tabAway, { type: 'select-tab', tab: 'bogus' as never })).toBe(tabAway);
  });

  it('requests item and group confirmations only for safe items', () => {
    const scanned = footprintReduce(
      footprintReduce(initialFootprintState(), { type: 'select-tab', tab: 'footprint' }),
      { type: 'scan-succeeded', report: sampleReport() },
    );
    expect(
      footprintReduce(scanned, { type: 'request-item-confirm', id: 'report-one' }).pendingConfirm,
    ).toBeNull();
    expect(
      footprintReduce(scanned, { type: 'request-item-confirm', id: 'info-one' }).pendingConfirm,
    ).toBeNull();
    expect(
      footprintReduce(scanned, { type: 'request-item-confirm', id: 'missing' }).pendingConfirm,
    ).toBeNull();
    const groupConfirm = footprintReduce(scanned, {
      type: 'request-group-confirm',
      group: 'sandboxes',
    });
    expect(groupConfirm.pendingConfirm).toEqual({ kind: 'group', group: 'sandboxes' });
    expect(groupConfirm.pendingCleanup).toEqual({ ids: ['safe-one'] });
    expect(
      footprintReduce(scanned, { type: 'request-group-confirm', group: 'repos' }).pendingConfirm,
    ).toBeNull();
    const cancelled = footprintReduce(groupConfirm, { type: 'cancel-confirm' });
    expect(cancelled.pendingConfirm).toBeNull();
    expect(cancelled.pendingCleanup).toBeNull();
  });

  it('builds group confirm copy, count pill labels and clears group confirms on switches', () => {
    const twoSafe: FootprintReport = {
      ...sampleReport(),
      groups: sampleReport().groups.map((group) =>
        group.id === 'sandboxes'
          ? { ...group, items: [...group.items, sampleItem({ id: 'safe-two', path: '/tmp/two' })] }
          : group,
      ),
    };
    expect(footprintGroupConfirmCopy(sampleReport(), 'sandboxes')).toBe(
      'Remove 1 safe items (1 KB)?',
    );
    expect(footprintGroupConfirmCopy(twoSafe, 'sandboxes')).toBe('Remove 2 safe items (2 KB)?');
    expect(footprintSafeCountLabel(1)).toBe('1 safe item');
    expect(footprintSafeCountLabel(2)).toBe('2 safe items');
    expect(footprintSafeItemsCountLabel(1)).toBe('1 safe items');
    expect(footprintSafeItemsCountLabel(2)).toBe('2 safe items');

    const scanned = footprintReduce(
      footprintReduce(initialFootprintState(), { type: 'select-tab', tab: 'footprint' }),
      { type: 'scan-succeeded', report: twoSafe },
    );
    const confirming = footprintReduce(scanned, {
      type: 'request-group-confirm',
      group: 'sandboxes',
    });
    expect(confirming.pendingConfirm).toEqual({ kind: 'group', group: 'sandboxes' });
    expect(confirming.pendingCleanup).toEqual({ ids: ['safe-one', 'safe-two'] });

    const groupSwitch = footprintReduce(confirming, { type: 'select-group', group: 'temp' });
    expect(groupSwitch.selectedGroup).toBe('temp');
    expect(groupSwitch.pendingConfirm).toBeNull();
    expect(groupSwitch.pendingCleanup).toBeNull();
    expect(groupSwitch.report).toEqual(twoSafe);

    const tabSwitch = footprintReduce(confirming, { type: 'select-tab', tab: 'skills' });
    expect(tabSwitch.activeTab).toBe('skills');
    expect(tabSwitch.pendingConfirm).toBeNull();
    expect(tabSwitch.pendingCleanup).toBeNull();
    expect(tabSwitch.report).toEqual(twoSafe);

    const started = footprintReduce(confirming, { type: 'cleanup-started' });
    expect(started.pendingConfirm).toBeNull();
    expect(started.pendingCleanup).toBeNull();
    expect(started.cleanup).toEqual({
      request: { ids: ['safe-one', 'safe-two'] },
      group: 'sandboxes',
      itemId: null,
    });
    expect(
      footprintReduce(started, { type: 'request-item-confirm', id: 'safe-one' }).pendingConfirm,
    ).toBeNull();
    expect(footprintReduce(started, { type: 'request-group-confirm', group: 'temp' })).toBe(
      started,
    );
    const away = footprintReduce(started, { type: 'select-group', group: 'temp' });
    expect(away.cleanup).toEqual(started.cleanup);
    const completed = footprintReduce(away, {
      type: 'cleanup-completed',
      group: 'temp',
      result: { ok: true, removed: ['safe-one', 'safe-two'], freedBytes: 2048, failed: [] },
    });
    expect(completed.results.sandboxes).toEqual({
      text: 'Removed 2 safe items — freed 2 KB',
      error: false,
    });
    expect(completed.results.temp).toBeUndefined();
    expect(footprintGroupStats(completed.report, 'sandboxes').safeCount).toBe(0);
    expect(footprintItemsForGroup(completed.report, 'sandboxes').map((item) => item.id)).toEqual([
      'report-one',
      'info-one',
    ]);
  });

  it('tracks copied command feedback and resets it', () => {
    const scanned = footprintReduce(
      footprintReduce(initialFootprintState(), { type: 'select-tab', tab: 'footprint' }),
      { type: 'scan-succeeded', report: sampleReport() },
    );
    expect(footprintCopyLabel(scanned, 'report-one')).toBe('Copy');
    const copied = footprintReduce(scanned, { type: 'copy-command', itemId: 'report-one' });
    expect(copied.copiedItemId).toBe('report-one');
    expect(footprintCopyLabel(copied, 'report-one')).toBe('Copied');
    expect(footprintCopyLabel(copied, 'safe-one')).toBe('Copy');
    expect(footprintReduce(scanned, { type: 'copy-command', itemId: 'safe-one' })).toBe(scanned);
    expect(footprintReduce(scanned, { type: 'copy-command', itemId: 'missing' })).toBe(scanned);
    const cleared = footprintReduce(copied, { type: 'clear-copied' });
    expect(cleared.copiedItemId).toBeNull();
    expect(footprintReduce(cleared, { type: 'clear-copied' })).toBe(cleared);
  });

  it('prunes removed items, updates totals and reports inline results', () => {
    const report = sampleReport();
    const scanned = footprintReduce(
      footprintReduce(initialFootprintState(), { type: 'select-tab', tab: 'footprint' }),
      { type: 'scan-succeeded', report },
    );
    const copied = footprintReduce(
      footprintReduce(scanned, { type: 'request-item-confirm', id: 'safe-one' }),
      { type: 'copy-command', itemId: 'report-one' },
    );
    const result: FootprintCleanupResult = {
      ok: true,
      removed: ['safe-one'],
      freedBytes: 1024,
      failed: [],
    };
    const removed = footprintReduce(copied, {
      type: 'cleanup-completed',
      group: 'sandboxes',
      result,
    });
    expect(footprintItemsForGroup(removed.report, 'sandboxes').map((item) => item.id)).toEqual([
      'report-one',
      'info-one',
    ]);
    expect(removed.results.sandboxes).toEqual({
      text: 'Removed /tmp/pocockpit-agent-one — freed 1 KB',
      error: false,
    });
    expect(removed.pendingConfirm).toBeNull();
    expect(removed.pendingCleanup).toBeNull();
    expect(removed.copiedItemId).toBe('report-one');
    expect(footprintGroupStats(removed.report, 'sandboxes')).toEqual({
      count: 2,
      bytes: 2_000_004_096,
      safeCount: 0,
      safeBytes: 0,
      reportBytes: 2_000_000_000,
    });
    expect(footprintReportTotals(removed.report).count).toBe(2);
  });

  it('reports group cleanup results and keeps items on failure', () => {
    const twoSafe: FootprintReport = {
      ...sampleReport(),
      groups: sampleReport().groups.map((group) =>
        group.id === 'sandboxes'
          ? { ...group, items: [...group.items, sampleItem({ id: 'safe-two', path: '/tmp/two' })] }
          : group,
      ),
    };
    const scanned = footprintReduce(
      footprintReduce(initialFootprintState(), { type: 'select-tab', tab: 'footprint' }),
      { type: 'scan-succeeded', report: twoSafe },
    );
    const confirming = footprintReduce(scanned, {
      type: 'request-group-confirm',
      group: 'sandboxes',
    });
    expect(confirming.pendingCleanup).toEqual({ ids: ['safe-one', 'safe-two'] });
    const cleaned = footprintReduce(confirming, {
      type: 'cleanup-completed',
      group: 'sandboxes',
      result: { ok: true, removed: ['safe-one', 'safe-two'], freedBytes: 2048, failed: [] },
    });
    expect(cleaned.results.sandboxes).toEqual({
      text: 'Removed 2 safe items — freed 2 KB',
      error: false,
    });
    expect(footprintItemsForGroup(cleaned.report, 'sandboxes')).toHaveLength(2);

    const partial = footprintReduce(confirming, {
      type: 'cleanup-completed',
      group: 'sandboxes',
      result: {
        ok: true,
        removed: ['safe-one'],
        freedBytes: 1024,
        failed: [{ id: 'safe-two', message: FOOTPRINT_CLEANUP_REFUSED_ERROR }],
      },
    });
    expect(partial.results.sandboxes).toEqual({
      text: 'Removed 1 safe item — freed 1 KB; 1 item could not be removed: Removal refused — the item no longer qualifies.',
      error: true,
    });
    expect(footprintItemsForGroup(partial.report, 'sandboxes').map((item) => item.id)).toEqual([
      'report-one',
      'info-one',
      'safe-two',
    ]);
    expect(footprintGroupStats(partial.report, 'sandboxes')).toEqual({
      count: 3,
      bytes: 2_000_005_120,
      safeCount: 1,
      safeBytes: 1024,
      reportBytes: 2_000_000_000,
    });
    expect(partial.pendingConfirm).toBeNull();

    const failed = footprintReduce(confirming, {
      type: 'cleanup-completed',
      group: 'sandboxes',
      result: { ok: false, error: 'Item no longer qualifies.' },
    });
    expect(failed.results.sandboxes).toEqual({
      text: 'Item no longer qualifies.',
      error: true,
    });
    expect(failed.report).toEqual(twoSafe);
    expect(failed.pendingConfirm).toBeNull();
    expect(
      footprintReduce(confirming, {
        type: 'cleanup-completed',
        group: 'sandboxes',
        result: { ok: true, removed: [], freedBytes: -1, failed: [] } as never,
      }),
    ).toBe(confirming);
  });

  it('keeps item result copy and pruning when the group switches during cleanup', () => {
    const report = sampleReport();
    const scanned = footprintReduce(
      footprintReduce(initialFootprintState(), { type: 'select-tab', tab: 'footprint' }),
      { type: 'scan-succeeded', report },
    );
    const confirming = footprintReduce(scanned, { type: 'request-item-confirm', id: 'safe-one' });
    const started = footprintReduce(confirming, { type: 'cleanup-started' });
    expect(started.pendingConfirm).toBeNull();
    expect(started.pendingCleanup).toBeNull();
    expect(started.cleanup).toEqual({
      request: { ids: ['safe-one'] },
      group: 'sandboxes',
      itemId: 'safe-one',
    });
    expect(
      footprintReduce(started, { type: 'request-item-confirm', id: 'report-one' }).pendingConfirm,
    ).toBeNull();
    expect(footprintReduce(started, { type: 'cleanup-started' })).toBe(started);

    const away = footprintReduce(started, { type: 'select-group', group: 'repos' });
    expect(away.cleanup).toEqual(started.cleanup);
    const completed = footprintReduce(away, {
      type: 'cleanup-completed',
      group: 'repos',
      result: { ok: true, removed: ['safe-one'], freedBytes: 1024, failed: [] },
    });
    expect(completed.cleanup).toBeNull();
    expect(completed.results.sandboxes).toEqual({
      text: 'Removed /tmp/pocockpit-agent-one — freed 1 KB',
      error: false,
    });
    expect(completed.results.repos).toBeUndefined();
    expect(footprintItemsForGroup(completed.report, 'sandboxes').map((item) => item.id)).toEqual([
      'report-one',
      'info-one',
    ]);
    expect(completed.pendingConfirm).toBeNull();

    const failed = footprintReduce(started, {
      type: 'cleanup-completed',
      group: 'sandboxes',
      result: { ok: false, error: 'Couldn’t remove /tmp/pocockpit-agent-one.' },
    });
    expect(failed.cleanup).toBeNull();
    expect(failed.report).toEqual(report);
    expect(failed.results.sandboxes).toEqual({
      text: 'Couldn’t remove /tmp/pocockpit-agent-one.',
      error: true,
    });
  });

  it('retains group and overall totals after pruning a removed safe item', () => {
    const report = sampleReport();
    const scanned = footprintReduce(
      footprintReduce(initialFootprintState(), { type: 'select-tab', tab: 'footprint' }),
      { type: 'scan-succeeded', report },
    );
    const before = footprintReportTotals(scanned.report);
    const confirming = footprintReduce(scanned, { type: 'request-item-confirm', id: 'safe-one' });
    const removed = footprintReduce(confirming, {
      type: 'cleanup-completed',
      group: 'sandboxes',
      result: { ok: true, removed: ['safe-one'], freedBytes: 1024, failed: [] },
    });
    expect(footprintGroupStats(removed.report, 'sandboxes')).toEqual({
      count: 2,
      bytes: 2_000_004_096,
      safeCount: 0,
      safeBytes: 0,
      reportBytes: 2_000_000_000,
    });
    expect(footprintReportTotals(removed.report)).toEqual({
      ...before,
      count: before.count - 1,
      bytes: before.bytes - 1024,
      safeCount: before.safeCount - 1,
      safeBytes: before.safeBytes - 1024,
    });
  });

  it('computes group and overall stats over empty and populated reports', () => {
    expect(footprintGroupStats(null, 'sandboxes')).toEqual({
      count: 0,
      bytes: 0,
      safeCount: 0,
      safeBytes: 0,
      reportBytes: 0,
    });
    expect(footprintReportTotals(null)).toEqual({
      count: 0,
      bytes: 0,
      safeCount: 0,
      safeBytes: 0,
      reportBytes: 0,
    });
    const state: FootprintUiState = initialFootprintState();
    expect(state.results).toEqual({});
    expect(footprintReportTotals(sampleReport())).toEqual({
      count: 3,
      bytes: 2_000_005_120,
      safeCount: 1,
      safeBytes: 1024,
      reportBytes: 2_000_000_000,
    });
  });
});
