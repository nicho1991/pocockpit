import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { APP_STATE_FILENAME, createStateStore, readAppState } from '../src/main/app-state';
import type { AppStateStore } from '../src/main/app-state';
import { createAttachmentStore } from '../src/main/attachment-store';
import type { Artifact } from '../src/shared/artifact';
import {
  EMPTY_ATTACHMENTS,
  artifactsSnapshot,
  clearSessionSandboxName,
  parseAttachmentsState,
  setSessionSandboxName,
  upsertSessionArtifact,
} from '../src/shared/attachment-store';
import type { AttachmentsState } from '../src/shared/attachment-store';

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

function tempStatePath(): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'pocockpit-attachments-'));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  return path.join(directory, APP_STATE_FILENAME);
}

const link: Artifact = {
  kind: 'link',
  title: 'Checkout prototype',
  ref: 'http://localhost:5173/checkout',
  description: 'Local prototype',
};

const image: Artifact = {
  kind: 'image',
  title: 'Hero screenshot',
  ref: '/work/alpha/shots/hero.png',
};

const report: Artifact = {
  kind: 'file',
  title: 'Report',
  ref: '/work/alpha/reports/report.csv',
};

describe('parseAttachmentsState', () => {
  it('parses Artifacts and a Sandbox Attachment keyed by Session id', () => {
    expect(
      parseAttachmentsState({
        sessions: {
          a1: { artifacts: [link, image], sandboxName: 'alpha-ab12cd' },
          b1: { sandboxName: 'beta-99zzzz' },
        },
      }),
    ).toEqual({
      sessions: {
        a1: { artifacts: [link, image], sandboxName: 'alpha-ab12cd' },
        b1: { artifacts: [], sandboxName: 'beta-99zzzz' },
      },
    });
  });

  it('rejects the whole section when it is not shaped as sessions', () => {
    for (const value of [null, undefined, [], 'attachments', { sessions: [] }, {}]) {
      expect(parseAttachmentsState(value)).toBeNull();
    }
  });

  it('drops malformed entries and fields without discarding valid sibling fields', () => {
    expect(
      parseAttachmentsState({
        sessions: {
          good: {
            artifacts: [
              link,
              { kind: 'video', title: 'Clip', ref: '/work/clip.mp4' },
              { kind: 'link', title: 'Broken', ref: '/work/index.html' },
              image,
              link,
            ],
            sandboxName: 'Bad Name!',
            unknown: true,
          },
          corruptArtifacts: { artifacts: 'nope', sandboxName: 'gamma-111111' },
          corruptSandboxName: { artifacts: [report], sandboxName: 42 },
          notAnObject: 'nope',
          badArtifacts: { artifacts: 'nope' },
          empty: { artifacts: [] },
          '': { artifacts: [image] },
        },
      }),
    ).toEqual({
      sessions: {
        good: { artifacts: [link, image] },
        corruptArtifacts: { artifacts: [], sandboxName: 'gamma-111111' },
        corruptSandboxName: { artifacts: [report] },
      },
    });
  });

  it('keeps the first Session claiming a duplicated Sandbox Name', () => {
    expect(
      parseAttachmentsState({
        sessions: {
          a1: { sandboxName: 'alpha-ab12cd' },
          b1: { artifacts: [image], sandboxName: 'alpha-ab12cd' },
          c1: { sandboxName: 'alpha-ab12cd' },
          d1: { artifacts: [report], sandboxName: 'beta-99zzzz' },
        },
      }),
    ).toEqual({
      sessions: {
        a1: { artifacts: [], sandboxName: 'alpha-ab12cd' },
        b1: { artifacts: [image] },
        d1: { artifacts: [report], sandboxName: 'beta-99zzzz' },
      },
    });
  });

  it('returns an empty state for an empty sessions map', () => {
    expect(parseAttachmentsState({ sessions: {} })).toEqual(EMPTY_ATTACHMENTS);
  });
});

describe('attachment state helpers', () => {
  it('upserts newest first and dedupes by ref per Session', () => {
    const updated: Artifact = { ...link, title: 'Checkout prototype v2' };
    let state = upsertSessionArtifact(EMPTY_ATTACHMENTS, 'a1', link);
    state = upsertSessionArtifact(state, 'a1', image);
    state = upsertSessionArtifact(state, 'a1', updated);

    expect(state).toEqual({ sessions: { a1: { artifacts: [updated, image] } } });
  });

  it('keeps Sessions isolated', () => {
    const state = upsertSessionArtifact(
      upsertSessionArtifact(EMPTY_ATTACHMENTS, 'a1', link),
      'b1',
      image,
    );

    expect(artifactsSnapshot(state)).toEqual({ sessions: { a1: [link], b1: [image] } });
  });

  it('enforces one Sandbox Attachment per Session and one Session per Sandbox Name', () => {
    const attached = setSessionSandboxName(EMPTY_ATTACHMENTS, 'a1', 'alpha-ab12cd');
    if (attached === null) {
      throw new Error('expected the first Sandbox Attachment to be accepted');
    }
    const withArtifacts = upsertSessionArtifact(attached, 'a1', link);

    const replaced = setSessionSandboxName(withArtifacts, 'a1', 'alpha-newone');
    expect(replaced?.sessions['a1']).toEqual({
      artifacts: [link],
      sandboxName: 'alpha-newone',
    });
    expect(setSessionSandboxName(withArtifacts, 'b1', 'alpha-ab12cd')).toBeNull();
    expect(setSessionSandboxName(EMPTY_ATTACHMENTS, 'a1', 'Not A Name')).toBeNull();
  });

  it('clears the Sandbox Name while keeping Artifacts', () => {
    const attached = setSessionSandboxName(EMPTY_ATTACHMENTS, 'a1', 'alpha-ab12cd');
    if (attached === null) {
      throw new Error('expected the first Sandbox Attachment to be accepted');
    }
    const state = upsertSessionArtifact(attached, 'a1', link);
    const cleared = clearSessionSandboxName(state, 'a1');

    expect(cleared).toEqual({ sessions: { a1: { artifacts: [link] } } });
    expect(clearSessionSandboxName(EMPTY_ATTACHMENTS, 'missing')).toEqual(EMPTY_ATTACHMENTS);
  });
});

describe('AttachmentStore persistence', () => {
  it('persists Artifacts in state.json keyed by Session id and loads them on launch', async () => {
    const statePath = tempStatePath();
    const appState = createStateStore(statePath, () => undefined);
    const store = createAttachmentStore({ appState, logError: () => undefined });

    expect(store.getArtifacts('a1')).toEqual([]);
    expect(store.publishArtifact('a1', link)).toEqual([link]);
    expect(store.publishArtifact('a1', image)).toEqual([image, link]);
    expect(store.publishArtifact('b1', report)).toEqual([report]);
    await store.flush();

    const saved = readAppState(statePath);
    expect(saved?.attachments).toEqual({
      sessions: {
        a1: { artifacts: [image, link] },
        b1: { artifacts: [report] },
      },
    });

    const reloaded = createAttachmentStore({
      appState: createStateStore(statePath),
      logError: () => undefined,
    });
    expect(reloaded.getArtifactSnapshot()).toEqual({
      sessions: { a1: [image, link], b1: [report] },
    });
  });

  it('preserves Artifacts when window and catalog state are saved afterwards', async () => {
    const statePath = tempStatePath();
    const appState = createStateStore(statePath, () => undefined);
    const store = createAttachmentStore({ appState, logError: () => undefined });

    store.publishArtifact('a1', link);
    await store.flush();
    expect(appState.saveWindowGeometry({ width: 900, height: 600, x: 1, y: 2 })).toBe(true);
    expect(
      appState.saveCatalog({ version: 4, projects: [], sessions: [], focusedSessionId: 'a1' }),
    ).toBe(true);

    const saved = readAppState(statePath);
    expect(saved?.attachments?.sessions['a1']?.artifacts).toEqual([link]);
    expect(saved?.window).toEqual({ width: 900, height: 600, x: 1, y: 2 });
    expect(saved?.catalog).toEqual({
      version: 4,
      projects: [],
      sessions: [],
      focusedSessionId: 'a1',
    });

    store.publishArtifact('a1', image);
    await store.flush();
    const afterStoreSave = readAppState(statePath);
    expect(afterStoreSave?.window).toEqual({ width: 900, height: 600, x: 1, y: 2 });
    expect(afterStoreSave?.catalog).toEqual({
      version: 4,
      projects: [],
      sessions: [],
      focusedSessionId: 'a1',
    });
    expect(afterStoreSave?.attachments?.sessions['a1']?.artifacts).toEqual([image, link]);
  });

  it('serializes queued saves in publication order and keeps writing after a failed save', async () => {
    const writes: AttachmentsState[] = [];
    let failuresLeft = 1;
    const appState: AppStateStore = {
      readState: () => null,
      getWindowGeometry: () => null,
      getCatalog: () => null,
      getAttachments: () => null,
      getQuestionnaires: () => null,
      getConversations: () => null,
      getRetros: () => null,
      getSkillPreferences: () => null,
      getSkillInvocations: () => null,
      saveWindowGeometry: () => true,
      saveCatalog: () => true,
      saveQuestionnaires: () => true,
      saveConversations: () => true,
      saveRetros: () => true,
      saveSkillPreferences: () => true,
      saveSkillInvocations: () => true,
      saveAttachments(attachments) {
        writes.push(attachments);
        if (failuresLeft > 0) {
          failuresLeft -= 1;
          return false;
        }
        return true;
      },
    };
    const store = createAttachmentStore({ appState, logError: () => undefined });

    store.publishArtifact('a1', link);
    const firstFlush = store.flush();
    store.publishArtifact('a1', image);
    store.publishArtifact('b1', report);
    await firstFlush;
    await store.flush();

    expect(writes).toEqual([
      { sessions: { a1: { artifacts: [link] } } },
      { sessions: { a1: { artifacts: [image, link] } } },
      { sessions: { a1: { artifacts: [image, link] }, b1: { artifacts: [report] } } },
    ]);
    expect(store.getArtifactSnapshot()).toEqual({
      sessions: { a1: [image, link], b1: [report] },
    });
  });

  it('persists every Artifact published before flush without loss', async () => {
    const statePath = tempStatePath();
    const appState = createStateStore(statePath, () => undefined);
    const store = createAttachmentStore({ appState, logError: () => undefined });

    store.publishArtifact('a1', link);
    store.publishArtifact('a1', image);
    store.publishArtifact('b1', report);
    store.publishArtifact('a1', { ...link, title: 'Checkout prototype v2' });

    await Promise.all([store.flush(), store.flush()]);
    await store.flush();

    const reloaded = createAttachmentStore({
      appState: createStateStore(statePath),
      logError: () => undefined,
    });
    expect(reloaded.getArtifactSnapshot()).toEqual({
      sessions: {
        a1: [{ ...link, title: 'Checkout prototype v2' }, image],
        b1: [report],
      },
    });
  });

  it('leaves no temp files behind after a store save', async () => {
    const statePath = tempStatePath();
    const appState = createStateStore(statePath, () => undefined);
    const store = createAttachmentStore({ appState, logError: () => undefined });

    store.publishArtifact('a1', link);
    await store.flush();

    expect(readdirSync(path.dirname(statePath))).toEqual([APP_STATE_FILENAME]);
    expect(JSON.parse(readFileSync(statePath, 'utf8'))).toEqual({
      attachments: { sessions: { a1: { artifacts: [link] } } },
    });
  });

  it('keeps the previous state.json intact when a save fails', async () => {
    const statePath = tempStatePath();
    const appState = createStateStore(statePath, () => undefined);
    const store = createAttachmentStore({ appState, logError: () => undefined });
    store.publishArtifact('a1', link);
    await store.flush();

    const directory = path.dirname(statePath);
    chmodSync(directory, 0o500);
    try {
      store.publishArtifact('a1', image);
      await store.flush();
    } finally {
      chmodSync(directory, 0o700);
    }

    expect(store.getArtifactSnapshot()).toEqual({ sessions: { a1: [image, link] } });
    expect(readAppState(statePath)?.attachments).toEqual({
      sessions: { a1: { artifacts: [link] } },
    });
    expect(readdirSync(directory)).toEqual([APP_STATE_FILENAME]);
  });

  it('loads a legacy state.json without an attachments section cleanly', () => {
    const statePath = tempStatePath();
    mkdirSync(path.dirname(statePath), { recursive: true });
    writeFileSync(
      statePath,
      JSON.stringify({ window: { width: 900, height: 600 }, catalog: { sessions: [] } }),
      'utf8',
    );
    const appState = createStateStore(statePath, () => undefined);
    const store = createAttachmentStore({ appState, logError: () => undefined });

    expect(store.getAttachments()).toEqual(EMPTY_ATTACHMENTS);
    expect(store.getArtifactSnapshot()).toEqual({ sessions: {} });
  });

  it('ignores a corrupt attachments section without losing window or catalog', async () => {
    const statePath = tempStatePath();
    mkdirSync(path.dirname(statePath), { recursive: true });
    writeFileSync(
      statePath,
      JSON.stringify({
        window: { width: 900, height: 600 },
        catalog: { sessions: [] },
        attachments: { sessions: 'corrupt' },
      }),
      'utf8',
    );
    const appState = createStateStore(statePath, () => undefined);

    expect(appState.getAttachments()).toBeNull();
    expect(appState.getWindowGeometry()).toEqual({ width: 900, height: 600 });
    expect(appState.getCatalog()).toEqual({ version: 4, projects: [], sessions: [] });

    const store = createAttachmentStore({ appState, logError: () => undefined });
    expect(store.getArtifactSnapshot()).toEqual({ sessions: {} });
    store.publishArtifact('a1', link);
    await store.flush();

    expect(readAppState(statePath)).toEqual({
      window: { width: 900, height: 600 },
      catalog: { version: 4, projects: [], sessions: [] },
      attachments: { sessions: { a1: { artifacts: [link] } } },
    });
  });

  it('keeps in-memory Artifacts and does not crash when persistence fails', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'pocockpit-attachments-blocked-'));
    cleanups.push(() => {
      rmSync(directory, { recursive: true, force: true });
    });
    const blocker = path.join(directory, 'blocker');
    writeFileSync(blocker, 'not a directory', 'utf8');
    const statePath = path.join(blocker, APP_STATE_FILENAME);
    const logged: string[] = [];
    const appState = createStateStore(statePath, (message) => {
      logged.push(message);
    });
    const store = createAttachmentStore({ appState, logError: () => undefined });

    expect(store.publishArtifact('a1', link)).toEqual([link]);
    await store.flush();

    expect(store.getArtifactSnapshot()).toEqual({ sessions: { a1: [link] } });
    expect(existsSync(statePath)).toBe(false);
    expect(logged.some((message) => message.includes('failed to read'))).toBe(true);
    expect(logged.some((message) => message.includes('failed to write'))).toBe(true);
  });

  it('ignores invalid Artifact publications without persisting them', async () => {
    const statePath = tempStatePath();
    const appState = createStateStore(statePath, () => undefined);
    const store = createAttachmentStore({ appState, logError: () => undefined });

    expect(
      store.publishArtifact('a1', {
        kind: 'link',
        title: 'Broken',
        ref: '/work/index.html',
      }),
    ).toEqual([]);
    expect(store.publishArtifact('', link)).toEqual([]);
    await store.flush();

    expect(store.getArtifactSnapshot()).toEqual({ sessions: {} });
    expect(readAppState(statePath)?.attachments).toBeUndefined();
  });

  it('round-trips Sandbox Attachments through state.json with cardinality', async () => {
    const statePath = tempStatePath();
    const appState = createStateStore(statePath, () => undefined);
    const store = createAttachmentStore({ appState, logError: () => undefined });

    expect(store.attachSandbox('a1', 'alpha-ab12cd')).toBe(true);
    expect(store.publishArtifact('a1', link)).toEqual([link]);
    expect(store.attachSandbox('b1', 'alpha-ab12cd')).toBe(false);
    expect(store.attachSandbox('b1', 'beta-99zzzz')).toBe(true);
    await store.flush();

    const reloaded = createAttachmentStore({
      appState: createStateStore(statePath),
      logError: () => undefined,
    });
    expect(reloaded.getSandboxName('a1')).toBe('alpha-ab12cd');
    expect(reloaded.getSandboxName('b1')).toBe('beta-99zzzz');
    expect(reloaded.getArtifacts('a1')).toEqual([link]);

    expect(reloaded.detachSandbox('a1')).toBe(true);
    expect(reloaded.detachSandbox('a1')).toBe(false);
    await reloaded.flush();
    expect(reloaded.getSandboxName('a1')).toBeNull();
    expect(reloaded.getArtifacts('a1')).toEqual([link]);
  });
});
