import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  RETRO_HANDOFFS_DIR_NAME,
  createRetroHandoffWriter,
  resolvePiAgentDir,
  resolveRetroHandoffsDir,
} from '../src/main/retro-handoff-writer';
import type { RetroHandoffFileSystem } from '../src/main/retro-handoff-writer';
import { renderRetroHandoff } from '../src/shared/retro-handoff';
import type { RetroRecord } from '../src/shared/retro';

const NOW = '2026-12-30T10:05:00.000Z';

const SUBMITTED: RetroRecord = {
  id: 'r-submitted',
  status: 'Submitted',
  context: 'Wrap-up findings',
  items: [
    {
      title: 'Tighten the seam',
      finding: 'Two modules own the same state.',
      acceptedFix: 'Move ownership into the Retro store.',
    },
    { title: 'Drop dead copy', finding: 'An obsolete label is still exported.' },
  ],
  remarks: 'Ship behind the existing flag.',
  createdAt: '2026-12-30T10:00:00.000Z',
  resolvedAt: NOW,
};

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

function tempHandoffsDir(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'pocockpit-handoffs-'));
  cleanups.push(() => {
    rmSync(root, { recursive: true, force: true });
  });
  return path.join(root, 'handoffs');
}

describe('agent-dir resolution', () => {
  it('honours the PI_CODING_AGENT_DIR override and defaults to ~/.pi/agent', () => {
    expect(resolvePiAgentDir({ PI_CODING_AGENT_DIR: '/custom/agent' }, '/home/tester')).toBe(
      '/custom/agent',
    );
    expect(resolvePiAgentDir({}, '/home/tester')).toBe('/home/tester/.pi/agent');
    expect(resolvePiAgentDir({ PI_CODING_AGENT_DIR: '   ' }, '/home/tester')).toBe(
      '/home/tester/.pi/agent',
    );
    expect(resolveRetroHandoffsDir({ PI_CODING_AGENT_DIR: '/custom/agent' }, '/home/tester')).toBe(
      path.join('/custom/agent', RETRO_HANDOFFS_DIR_NAME),
    );
    expect(resolveRetroHandoffsDir({}, '/home/tester')).toBe(
      path.join('/home/tester/.pi/agent', RETRO_HANDOFFS_DIR_NAME),
    );
  });
});

describe('Retro Handoff writer', () => {
  it('creates the handoffs directory and writes the rendered document', () => {
    const handoffsDir = tempHandoffsDir();
    const writer = createRetroHandoffWriter({ handoffsDir, now: () => NOW });

    const result = writer.write({
      record: SUBMITTED,
      slug: { projectName: 'Pocockpit' },
    });

    const expectedPath = path.join(handoffsDir, 'pocockpit.md');
    expect(result).toEqual({
      ok: true,
      path: expectedPath,
      document: renderRetroHandoff(SUBMITTED, { path: expectedPath }),
    });
    expect(existsSync(expectedPath)).toBe(true);
    expect(readFileSync(expectedPath, 'utf8')).toBe(
      renderRetroHandoff(SUBMITTED, { path: expectedPath }),
    );
    expect(readdirSync(handoffsDir)).toEqual(['pocockpit.md']);
  });

  it('uses the Session title slug when the Session has no Project', () => {
    const handoffsDir = tempHandoffsDir();
    const writer = createRetroHandoffWriter({ handoffsDir, now: () => NOW });

    const result = writer.write({ record: SUBMITTED, slug: { sessionTitle: 'Retro UI!' } });

    expect(result.ok && result.path).toBe(path.join(handoffsDir, 'retro-ui.md'));
  });

  it('collapses punctuation and Unicode through the injected slug source', () => {
    const handoffsDir = tempHandoffsDir();
    const writer = createRetroHandoffWriter({
      handoffsDir,
      now: () => NOW,
      slugFor: () => 'Pocockpit — Retro UI (v2)!!',
    });

    const result = writer.write({ record: SUBMITTED, slug: { sessionTitle: 'ignored' } });

    expect(result.ok && result.path).toBe(path.join(handoffsDir, 'pocockpit-retro-ui-v2.md'));
  });

  it('never overwrites an existing handoff and appends -2, -3 in order', () => {
    const handoffsDir = tempHandoffsDir();
    const writer = createRetroHandoffWriter({ handoffsDir, now: () => NOW });
    const first = writer.write({ record: SUBMITTED, slug: { projectName: 'Pocockpit' } });
    expect(first.ok).toBe(true);

    const second = writer.write({ record: SUBMITTED, slug: { projectName: 'Pocockpit' } });
    const third = writer.write({ record: SUBMITTED, slug: { projectName: 'Pocockpit' } });

    expect(second.ok && second.path).toBe(path.join(handoffsDir, 'pocockpit-2.md'));
    expect(third.ok && third.path).toBe(path.join(handoffsDir, 'pocockpit-3.md'));
    const files = readdirSync(handoffsDir).sort();
    expect(files).toEqual(['pocockpit-2.md', 'pocockpit-3.md', 'pocockpit.md']);
    const firstDocument = readFileSync(path.join(handoffsDir, 'pocockpit.md'), 'utf8');
    expect(firstDocument).toContain('/implement, read ');
  });

  it('skips slots already taken on disk before choosing the next free filename', () => {
    const handoffsDir = tempHandoffsDir();
    const writer = createRetroHandoffWriter({ handoffsDir, now: () => NOW });
    const created = writer.write({ record: SUBMITTED, slug: { projectName: 'Pocockpit' } });
    expect(created.ok).toBe(true);
    writeFileSync(path.join(handoffsDir, 'pocockpit-2.md'), 'existing', 'utf8');

    const next = writer.write({ record: SUBMITTED, slug: { projectName: 'Pocockpit' } });

    expect(next.ok && next.path).toBe(path.join(handoffsDir, 'pocockpit-3.md'));
    expect(readFileSync(path.join(handoffsDir, 'pocockpit-2.md'), 'utf8')).toBe('existing');
  });

  it('leaves no partial file and reports the error when the write fails', () => {
    const handoffsDir = tempHandoffsDir();
    const fileSystem: RetroHandoffFileSystem = {
      ensureDir() {
        return undefined;
      },
      exists() {
        return false;
      },
      writeNew() {
        throw new Error('disk full');
      },
    };
    const writer = createRetroHandoffWriter({ handoffsDir, now: () => NOW, fileSystem });

    const result = writer.write({ record: SUBMITTED, slug: { projectName: 'Pocockpit' } });

    expect(result).toEqual({ ok: false, error: 'disk full' });
    expect(existsSync(path.join(handoffsDir, 'pocockpit.md'))).toBe(false);
  });

  it('reports the error when the handoffs directory cannot be created', () => {
    const writer = createRetroHandoffWriter({
      handoffsDir: '/nowhere/handoffs',
      now: () => NOW,
      fileSystem: {
        ensureDir() {
          throw new Error('EACCES');
        },
        exists() {
          return false;
        },
        writeNew() {
          return undefined;
        },
      },
    });

    expect(writer.write({ record: SUBMITTED, slug: { projectName: 'Pocockpit' } })).toEqual({
      ok: false,
      error: 'EACCES',
    });
  });

  it('removes a written handoff file when a Submit fails after the write', () => {
    const handoffsDir = tempHandoffsDir();
    const writer = createRetroHandoffWriter({ handoffsDir, now: () => NOW });
    const result = writer.write({ record: SUBMITTED, slug: { projectName: 'Pocockpit' } });
    if (!result.ok) {
      throw new Error(result.error);
    }

    writer.remove(result.path);

    expect(existsSync(result.path)).toBe(false);
  });

  it('passes the multi-Session /to-spec option through to the document', () => {
    const handoffsDir = tempHandoffsDir();
    const writer = createRetroHandoffWriter({ handoffsDir, now: () => NOW });

    const result = writer.write({
      record: SUBMITTED,
      slug: { projectName: 'Pocockpit' },
      spansMultipleSessions: true,
    });

    expect(result.ok && result.document).toContain('/to-spec');
  });
});
