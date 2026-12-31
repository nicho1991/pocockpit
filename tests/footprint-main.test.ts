import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { createFootprintScanner } from '../src/main/footprint';
import type { FootprintPaths } from '../src/main/footprint';
import type { PodmanCommandResult, PodmanRunner } from '../src/main/sandbox-observation';
import type { FootprintItem, FootprintReport } from '../src/shared/footprint';
import type { SandboxEnvironment } from '../src/shared/sandbox';

const cleanups: (() => void)[] = [];
const ENVIRONMENT: SandboxEnvironment = { XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/tester' };

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

function tempDir(prefix: string): string {
  const directory = mkdtempSync(path.join(tmpdir(), prefix));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

function writeFile(filePath: string, bytes: number): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, Buffer.alloc(bytes, 1));
}

function setupHome(): { home: string; paths: FootprintPaths } {
  const home = tempDir('pocockpit-footprint-home-');
  const paths: FootprintPaths = {
    appConfigDir: path.join(home, '.config', 'pocockpit'),
    stateFile: path.join(home, '.config', 'pocockpit', 'state.json'),
    home,
    systemTemp: path.join(home, 'tmp'),
    sandboxCacheDir: path.join(home, '.cache', 'kde-sandbox'),
    runtimeSnapshotDir: path.join(home, 'runtime-snapshots'),
    projectDirectories: () => [],
  };
  return { home, paths };
}

interface FakePodmanOptions {
  readonly image?: string | null;
  readonly ps?: string | null;
  readonly inspect?: string | null;
  readonly missing?: boolean;
  readonly fail?: boolean;
}

function fakePodman(options: FakePodmanOptions = {}): {
  readonly runner: PodmanRunner;
  readonly calls: readonly string[][];
} {
  const calls: string[][] = [];
  const runner: PodmanRunner = (args) => {
    calls.push([...args]);
    if (options.missing === true) {
      return Promise.resolve({ ok: false, stdout: '', stderr: '', missing: true });
    }
    if (options.fail === true) {
      return Promise.resolve({ ok: false, stdout: '', stderr: 'failed', missing: false });
    }
    if (args[0] === 'image' && args[1] === 'inspect') {
      const image = options.image === undefined ? '7700000000' : options.image;
      return Promise.resolve(
        image === null
          ? { ok: false, stdout: '', stderr: 'no image', missing: false }
          : { ok: true, stdout: `${image}\n`, stderr: '', missing: false },
      );
    }
    if (args[0] === 'ps') {
      const ps = options.ps === undefined ? '' : options.ps;
      return Promise.resolve(
        ps === null
          ? { ok: false, stdout: '', stderr: 'ps failed', missing: false }
          : { ok: true, stdout: ps, stderr: '', missing: false },
      );
    }
    if (args[0] === 'inspect') {
      const inspect = options.inspect === undefined ? '123456\n' : options.inspect;
      return Promise.resolve(
        inspect === null
          ? { ok: false, stdout: '', stderr: 'inspect failed', missing: false }
          : { ok: true, stdout: inspect, stderr: '', missing: false },
      );
    }
    const result: PodmanCommandResult = {
      ok: false,
      stdout: '',
      stderr: 'unexpected podman command',
      missing: false,
    };
    return Promise.resolve(result);
  };
  return { runner, calls };
}

function sandboxes(report: FootprintReport): readonly FootprintItem[] {
  return report.groups.find((group) => group.id === 'sandboxes')?.items ?? [];
}

function itemById(report: FootprintReport, id: string): FootprintItem | undefined {
  return sandboxes(report).find((item) => item.id === id);
}

async function scanReport(options: {
  readonly paths: FootprintPaths;
  readonly live?: readonly string[];
  readonly attached?: readonly string[];
  readonly podman?: FakePodmanOptions;
}): Promise<FootprintReport> {
  const podman = fakePodman(options.podman ?? {});
  const scanner = createFootprintScanner({
    paths: options.paths,
    runPodman: podman.runner,
    sandboxEnvironment: ENVIRONMENT,
    liveSandboxNames: () => options.live ?? [],
    sandboxAttachmentNames: () => options.attached ?? [],
    now: () => '2026-01-02T03:04:05.000Z',
  });
  const result = await scanner.scan();
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(result.error);
  }
  return result.report;
}

describe('Footprint main scanner: Sandboxes rules', () => {
  it('classifies live dirs as info, orphan dirs as safe, and podman/runtime as report-only', async () => {
    const { paths } = setupHome();
    writeFile(path.join(paths.sandboxCacheDir, 'live-one', 'out', 'capture.bin'), 1200);
    writeFile(path.join(paths.sandboxCacheDir, 'live-one', 'logs', 'launch-1.log'), 300);
    writeFile(path.join(paths.sandboxCacheDir, 'attached-one', 'out', 'keep.bin'), 512);
    writeFile(path.join(paths.sandboxCacheDir, 'orphan-one', 'out', 'old.bin'), 2048);
    writeFile(path.join(paths.sandboxCacheDir, 'orphan-one', 'logs', 'old.log'), 128);
    writeFile(path.join(paths.runtimeSnapshotDir, 'snapshot.json'), 64);
    writeFile(path.join(paths.sandboxCacheDir, 'Not_Sandbox', 'out', 'ignored.bin'), 5);
    writeFile(path.join(paths.sandboxCacheDir, 'plain-file'), 5);

    const report = await scanReport({
      paths,
      live: ['live-one'],
      attached: ['attached-one'],
      podman: {
        image: '7700000000',
        ps: 'kde-sandbox-live-one\trunning\nkde-sandbox-stopped-one\texited\nkde-sandbox-stopped-two\tcreated\n',
        inspect: '1000\n250\n',
      },
    });

    expect(report.scannedAt).toBe('2026-01-02T03:04:05.000Z');
    expect(report.groups.map((group) => group.id)).toEqual([
      'app-data',
      'sandboxes',
      'temp',
      'repos',
    ]);
    expect(
      report.groups
        .filter((group) => group.id !== 'sandboxes')
        .every((group) => group.items.length === 0),
    ).toBe(true);

    expect(itemById(report, 'sandbox-dir-live-one')).toEqual({
      id: 'sandbox-dir-live-one',
      path: '~/.cache/kde-sandbox/live-one',
      meta: 'Live Sandbox — outbox kept',
      size: 1500,
      status: 'info',
      statusLabel: 'Live',
    });
    expect(itemById(report, 'sandbox-dir-attached-one')).toEqual({
      id: 'sandbox-dir-attached-one',
      path: '~/.cache/kde-sandbox/attached-one',
      meta: 'Sandbox Attachment — kept',
      size: 512,
      status: 'info',
      statusLabel: 'Kept',
    });
    expect(itemById(report, 'sandbox-dir-orphan-one')).toEqual({
      id: 'sandbox-dir-orphan-one',
      path: '~/.cache/kde-sandbox/orphan-one',
      meta: 'Orphan outbox/logs — no live Sandbox, no Sandbox Attachment',
      size: 2176,
      status: 'safe',
      statusLabel: 'Orphan',
    });
    expect(itemById(report, 'sandbox-dir-Not_Sandbox')).toBeUndefined();
    expect(itemById(report, 'sandbox-dir-plain-file')).toBeUndefined();

    expect(itemById(report, 'sandbox-podman-image')).toEqual({
      id: 'sandbox-podman-image',
      path: 'localhost/kde-sandbox:43',
      meta: 'Podman image — sandbox storage',
      size: 7_700_000_000,
      status: 'report',
      statusLabel: 'Report only',
      command: 'podman rmi localhost/kde-sandbox:43',
    });
    expect(itemById(report, 'sandbox-podman-containers')).toEqual({
      id: 'sandbox-podman-containers',
      path: 'podman containers (localhost/kde-sandbox:43)',
      meta: '2 stopped containers',
      size: 1250,
      status: 'report',
      statusLabel: 'Report only',
      command: 'podman ps -a --filter ancestor=localhost/kde-sandbox:43 -q | xargs -r podman rm',
    });
    expect(itemById(report, 'sandbox-runtime-snapshots')).toEqual({
      id: 'sandbox-runtime-snapshots',
      path: '~/runtime-snapshots',
      meta: 'Runtime state for stopped Sandboxes',
      size: 64,
      status: 'report',
      statusLabel: 'Report only',
      command: `rm -rf '${paths.runtimeSnapshotDir}'`,
    });
  });

  it('never classifies a live or attached dir as safe, even when both reference it', async () => {
    const { paths } = setupHome();
    writeFile(path.join(paths.sandboxCacheDir, 'both-one', 'out', 'file.bin'), 10);
    const liveReport = await scanReport({ paths, live: ['both-one'], attached: ['both-one'] });
    expect(itemById(liveReport, 'sandbox-dir-both-one')).toMatchObject({
      status: 'info',
      statusLabel: 'Live',
    });

    const attachedReport = await scanReport({ paths, attached: ['both-one'] });
    expect(itemById(attachedReport, 'sandbox-dir-both-one')).toMatchObject({
      status: 'info',
      statusLabel: 'Kept',
    });
    expect(sandboxes(attachedReport).filter((item) => item.status === 'safe')).toEqual([]);

    const orphanReport = await scanReport({ paths });
    expect(itemById(orphanReport, 'sandbox-dir-both-one')).toMatchObject({
      status: 'safe',
      statusLabel: 'Orphan',
    });
  });

  it('fails closed when live or attachment lookups fail', async () => {
    const { paths } = setupHome();
    writeFile(path.join(paths.sandboxCacheDir, 'orphan-one', 'out', 'file.bin'), 10);
    const scanner = createFootprintScanner({
      paths,
      runPodman: fakePodman({ image: null, ps: null }).runner,
      sandboxEnvironment: ENVIRONMENT,
      liveSandboxNames: () => {
        throw new Error('lookup failed');
      },
      sandboxAttachmentNames: () => [],
      now: () => '2026-01-02T03:04:05.000Z',
    });
    const result = await scanner.scan();
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    const item = itemById(result.report, 'sandbox-dir-orphan-one');
    expect(item).toMatchObject({ status: 'info', statusLabel: 'Kept' });
    expect(sandboxes(result.report).filter((entry) => entry.status === 'safe')).toEqual([]);
  });

  it('tolerates absent directories, missing podman and failed commands with empty groups', async () => {
    const { paths } = setupHome();
    const report = await scanReport({ paths, podman: { missing: true } });
    expect(sandboxes(report)).toEqual([]);
    expect(report.groups).toHaveLength(4);
    expect(report.groups.every((group) => group.items.length === 0)).toBe(true);

    const failed = await scanReport({ paths, podman: { fail: true } });
    expect(sandboxes(failed)).toEqual([]);

    const noImage = await scanReport({
      paths,
      podman: { image: null, ps: 'kde-sandbox-live-one\trunning\n', inspect: null },
    });
    expect(sandboxes(noImage)).toEqual([]);

    const onlyRunning = await scanReport({
      paths,
      podman: { image: null, ps: 'kde-sandbox-live-one\trunning\n', inspect: null },
    });
    expect(onlyRunning.groups.find((group) => group.id === 'sandboxes')?.items).toEqual([]);
  });

  it('skips stopped-container inspect failures and malformed rows without dropping the item', async () => {
    const { paths } = setupHome();
    const report = await scanReport({
      paths,
      podman: {
        image: null,
        ps: 'kde-sandbox-one\texited\n\nbad-line\nkde-sandbox-two\tExited\n',
        inspect: 'not-a-number\n',
      },
    });
    expect(itemById(report, 'sandbox-podman-containers')).toMatchObject({
      meta: '2 stopped containers',
      size: 0,
      status: 'report',
      statusLabel: 'Report only',
    });
  });

  it('uses the real filesystem size for nested directories and ignores missing ones', async () => {
    const { paths } = setupHome();
    writeFile(path.join(paths.sandboxCacheDir, 'orphan-one', 'out', 'a.bin'), 100);
    writeFile(path.join(paths.sandboxCacheDir, 'orphan-one', 'logs', 'b.log'), 50);
    writeFile(path.join(paths.sandboxCacheDir, 'orphan-one', 'out', 'nested', 'c.bin'), 25);
    const report = await scanReport({ paths, podman: { image: null, ps: null } });
    expect(itemById(report, 'sandbox-dir-orphan-one')).toMatchObject({
      size: 175,
      status: 'safe',
      statusLabel: 'Orphan',
    });

    const missingReport = await scanReport({
      paths: { ...paths, sandboxCacheDir: path.join(paths.home, 'nope') },
      podman: { image: null, ps: null },
    });
    expect(sandboxes(missingReport)).toEqual([]);
  });

  it('returns only report items for podman when the image exists but no containers are stopped', async () => {
    const { paths } = setupHome();
    const report = await scanReport({
      paths,
      podman: { image: '123', ps: 'kde-sandbox-live-one\trunning\n', inspect: null },
    });
    expect(sandboxes(report).map((item) => item.id)).toEqual(['sandbox-podman-image']);
  });
});
