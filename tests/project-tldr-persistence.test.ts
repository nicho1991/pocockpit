import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { createStateStore, parseAppState, readAppState } from '../src/main/app-state';
import { createSessionStore } from '../src/main/session-store';

const PARAGRAPH =
  'Payout reconciliation matches Stripe payouts against the internal ledger. Ledger diffs run on live payouts and the matching PR awaits review.';

const directories: string[] = [];

function tempStatePath(): string {
  const directory = mkdtempSync(join(tmpdir(), 'pocockpit-tldr-'));
  directories.push(directory);
  return join(directory, 'state.json');
}

afterEach(() => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) {
      rmSync(directory, { recursive: true, force: true });
    }
  }
});

const discover = () => Promise.resolve([]);

describe('Project TLDR persistence', () => {
  it('parses old Projects without a TLDR record as never written', () => {
    const state = parseAppState({
      catalog: {
        version: 4,
        projects: [
          {
            id: 'p_old',
            name: 'Legacy',
            notes: 'Keep',
            archived: false,
            directory: '/work/legacy',
            branch: 'feat/teal-kyoto-otter',
            initialRepoPaths: [],
          },
        ],
        sessions: [],
      },
    });
    expect(state?.catalog?.projects).toEqual([
      {
        id: 'p_old',
        name: 'Legacy',
        notes: 'Keep',
        archived: false,
        directory: '/work/legacy',
        branch: 'feat/teal-kyoto-otter',
        initialRepoPaths: [],
      },
    ]);
    expect(state?.catalog?.projects[0]).not.toHaveProperty('tldr');
  });

  it('loads the old stored shape with lastAttempt and persists only the paragraph', async () => {
    const statePath = tempStatePath();
    writeFileSync(
      statePath,
      JSON.stringify({
        catalog: {
          version: 4,
          projects: [
            {
              id: 'p_one',
              name: 'Payout reconciliation',
              notes: 'Remember the freeze.',
              archived: false,
              directory: '/work/payout',
              branch: 'feat/teal-kyoto-otter',
              initialRepoPaths: [],
              tldr: { paragraph: PARAGRAPH, lastAttempt: 'succeeded' },
            },
          ],
          sessions: [],
        },
      }),
    );
    const store = createSessionStore({
      appState: createStateStore(statePath, () => undefined),
      discover,
    });
    const catalog = await store.refresh();
    expect(catalog.projects).toEqual([
      {
        id: 'p_one',
        name: 'Payout reconciliation',
        notes: 'Remember the freeze.',
        archived: false,
        directory: '/work/payout',
        branch: 'feat/teal-kyoto-otter',
        initialRepoPaths: [],
        tldr: { paragraph: PARAGRAPH },
      },
    ]);

    store.renameProject('p_one', 'Renamed');
    expect(readAppState(statePath, () => undefined)?.catalog?.projects).toEqual([
      {
        id: 'p_one',
        name: 'Renamed',
        notes: 'Remember the freeze.',
        archived: false,
        directory: '/work/payout',
        branch: 'feat/teal-kyoto-otter',
        initialRepoPaths: [],
        tldr: { paragraph: PARAGRAPH },
      },
    ]);
    const persistedRaw = readFileSync(statePath, 'utf8');
    expect(persistedRaw).not.toContain('lastAttempt');
  });

  it('loads old failed attempts as their stored paragraph only', async () => {
    const statePath = tempStatePath();
    writeFileSync(
      statePath,
      JSON.stringify({
        catalog: {
          version: 4,
          projects: [
            {
              id: 'p_prior',
              name: 'Prior',
              notes: '',
              archived: false,
              directory: '/work/prior',
              branch: 'feat/teal-kyoto-otter',
              initialRepoPaths: [],
              tldr: { paragraph: PARAGRAPH, lastAttempt: 'failed' },
            },
            {
              id: 'p_first',
              name: 'First',
              notes: '',
              archived: false,
              directory: '/work/first',
              branch: 'feat/amber-lisbon-otter',
              initialRepoPaths: [],
              tldr: { paragraph: null, lastAttempt: 'failed' },
            },
          ],
          sessions: [],
        },
      }),
    );
    const store = createSessionStore({
      appState: createStateStore(statePath, () => undefined),
      discover,
    });
    const catalog = await store.refresh();
    expect(catalog.projects.map((project) => project.tldr)).toEqual([
      { paragraph: PARAGRAPH },
      { paragraph: null },
    ]);
  });

  it('persists a set_project_tldr save as a paragraph record and reloads it', async () => {
    const statePath = tempStatePath();
    writeFileSync(
      statePath,
      JSON.stringify({
        catalog: {
          version: 4,
          projects: [
            {
              id: 'p_one',
              name: 'Payout reconciliation',
              notes: '',
              archived: false,
              directory: '/work/payout',
              branch: 'feat/teal-kyoto-otter',
              initialRepoPaths: [],
            },
          ],
          sessions: [],
        },
      }),
    );
    const store = createSessionStore({
      appState: createStateStore(statePath, () => undefined),
      discover,
    });
    const paragraph = 'Ledger sync ships payout reconciliation for live Stripe payouts.';
    const catalog = await store.refresh();
    expect(catalog.projects[0]?.tldr).toBeUndefined();

    const updated = store.setProjectTldr('p_one', { paragraph });
    expect(updated.projects[0]?.tldr).toEqual({ paragraph });
    expect(readAppState(statePath, () => undefined)?.catalog?.projects[0]?.tldr).toEqual({
      paragraph,
    });
    expect(readFileSync(statePath, 'utf8')).not.toContain('lastAttempt');

    const reloaded = createSessionStore({
      appState: createStateStore(statePath, () => undefined),
      discover,
    });
    const next = await reloaded.refresh();
    expect(next.projects[0]?.tldr).toEqual({ paragraph });
  });

  it('never persists live updating state and ignores a stray updating field on load', async () => {
    const statePath = tempStatePath();
    writeFileSync(
      statePath,
      JSON.stringify({
        catalog: {
          version: 4,
          projects: [
            {
              id: 'p_one',
              name: 'Acme',
              notes: '',
              archived: false,
              directory: '/work/acme',
              branch: 'feat/teal-kyoto-otter',
              initialRepoPaths: [],
              tldr: { paragraph: PARAGRAPH },
              tldrUpdating: true,
            },
          ],
          sessions: [],
        },
      }),
    );
    const store = createSessionStore({
      appState: createStateStore(statePath, () => undefined),
      discover,
    });
    const catalog = await store.refresh();
    expect(catalog.projects[0]).not.toHaveProperty('tldrUpdating');
    const persistedRaw = readFileSync(statePath, 'utf8');
    expect(persistedRaw).not.toContain('tldrUpdating');
    expect(readAppState(statePath, () => undefined)?.catalog?.projects[0]?.tldr).toEqual({
      paragraph: PARAGRAPH,
    });
  });

  it('treats malformed TLDR records as absent while keeping the Project and its Sessions', () => {
    const project = {
      id: 'p_one',
      name: 'Acme',
      notes: '',
      archived: false,
      directory: '/work/acme',
      branch: 'feat/teal-kyoto-otter',
      initialRepoPaths: [],
    };
    const session = { id: 's_one', path: '/pi/s_one.jsonl', archived: false, projectId: 'p_one' };
    for (const tldr of [
      'text',
      7,
      [],
      { paragraph: 7 },
      { paragraph: 7, lastAttempt: 'succeeded' },
    ]) {
      const parsed = parseAppState({
        catalog: { version: 4, projects: [{ ...project, tldr }], sessions: [session] },
      });
      expect(parsed?.catalog?.projects).toEqual([project]);
      expect(parsed?.catalog?.sessions).toEqual([session]);
    }
    expect(
      parseAppState({
        catalog: { version: 4, projects: [{ ...project, tldr: null }], sessions: [] },
      })?.catalog?.projects,
    ).toEqual([project]);
    expect(
      parseAppState({
        catalog: {
          version: 4,
          projects: [{ ...project, tldr: { paragraph: PARAGRAPH } }],
          sessions: [],
        },
      })?.catalog?.projects,
    ).toEqual([{ ...project, tldr: { paragraph: PARAGRAPH } }]);
    expect(
      parseAppState({
        catalog: {
          version: 4,
          projects: [{ ...project, tldr: { paragraph: '  ', lastAttempt: 'failed' } }],
          sessions: [],
        },
      })?.catalog?.projects,
    ).toEqual([{ ...project, tldr: { paragraph: null } }]);
    expect(
      parseAppState({
        catalog: {
          version: 4,
          projects: [{ ...project, tldr: { paragraph: null, lastAttempt: 'cancelled' } }],
          sessions: [],
        },
      })?.catalog?.projects,
    ).toEqual([{ ...project, tldr: { paragraph: null } }]);
  });
});
