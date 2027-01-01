import { describe, expect, it } from 'vitest';

import {
  parseCatalogSnapshot,
  parseCreateProjectDetailsRequest,
  parseCreateProjectRequest,
  parseCreateProjectResult,
  parseInspectProjectDirectoryRequest,
  parseProjectDirectoryInspection,
  parseProjectRecord,
  parseProjectReposRequest,
  parseProjectReposSnapshot,
  parseSetProjectDirectoryRequest,
  parseSuggestedProjectBranch,
  parseSuggestedProjectBranchRequest,
} from '../src/shared/bridge';

describe('Project Bridge v4 parsers', () => {
  it('parses full createProject requests with name, directory, branch and note', () => {
    expect(
      parseCreateProjectRequest({
        name: '  Acme   Labs ',
        directory: '/proj/',
        branch: 'feat/teal-kyoto-otter',
        note: 'Remember this',
      }),
    ).toEqual({
      name: 'Acme Labs',
      directory: '/proj',
      branch: 'feat/teal-kyoto-otter',
      note: 'Remember this',
    });
    expect(parseCreateProjectRequest({ name: 'Acme' })).toBeNull();
    for (const value of [
      { name: 'Acme', directory: '', branch: 'feat/teal-kyoto-otter' },
      { name: 'Acme', directory: '/proj', branch: 'main' },
      { name: 'Acme', directory: '/proj', branch: 'feat/teal-kyoto-otter', note: 7 },
    ]) {
      expect(parseCreateProjectRequest(value)).toBeNull();
    }
    expect(
      parseCreateProjectDetailsRequest({
        name: 'Acme',
        directory: '/proj',
        branch: 'feat/teal-kyoto-otter',
      }),
    ).toEqual({
      name: 'Acme',
      directory: '/proj',
      branch: 'feat/teal-kyoto-otter',
      note: '',
    });
  });

  it('parses structured createProject success and collision failures', () => {
    const project = {
      id: 'p_1',
      name: 'Acme',
      notes: '',
      archived: false,
      directory: '/proj',
      branch: 'feat/teal-kyoto-otter',
      initialRepoPaths: ['alpha'],
    };
    expect(parseProjectRecord(project)).toEqual(project);
    expect(parseCreateProjectResult({ ok: true, project })).toEqual({ ok: true, project });
    expect(
      parseCreateProjectResult({
        ok: false,
        reason: 'branch-collision',
        error: 'Branch already in use.',
      }),
    ).toEqual({ ok: false, reason: 'branch-collision', error: 'Branch already in use.' });
    for (const value of [
      null,
      { ok: true, project: { id: 'p' } },
      { ok: false, reason: 'other', error: 'x' },
      { ok: false, reason: 'branch-collision' },
      { ok: false, reason: 'failed' },
    ]) {
      expect(parseCreateProjectResult(value)).toBeNull();
    }
  });

  it('accepts root-repo baseline paths and generic failures in createProject payloads', () => {
    const rootProject = {
      id: 'p_root',
      name: 'Root',
      notes: '',
      archived: false,
      directory: '/proj',
      branch: 'feat/teal-kyoto-otter',
      initialRepoPaths: [''],
    };
    expect(parseProjectRecord(rootProject)).toEqual(rootProject);
    expect(parseCreateProjectResult({ ok: true, project: rootProject })).toEqual({
      ok: true,
      project: rootProject,
    });
    expect(parseProjectRecord({ ...rootProject, initialRepoPaths: [' alpha '] })).toMatchObject({
      initialRepoPaths: ['alpha'],
    });
    for (const initialRepoPaths of [['   '], [7]]) {
      expect(parseProjectRecord({ ...rootProject, initialRepoPaths })).toBeNull();
    }
    expect(
      parseCreateProjectResult({
        ok: false,
        reason: 'failed',
        error: 'Couldn’t create Project.',
      }),
    ).toEqual({ ok: false, reason: 'failed', error: 'Couldn’t create Project.' });
  });

  it('parses optional stored TLDR records, tolerates the old shape and rejects malformed ones', () => {
    const base = {
      id: 'p_1',
      name: 'Acme',
      notes: '',
      archived: false,
      directory: '/proj',
      branch: 'feat/teal-kyoto-otter',
      initialRepoPaths: [],
    };
    const tldr = { paragraph: 'Ships the ledger sync.' };
    expect(parseProjectRecord(base)).toEqual(base);
    expect(parseProjectRecord({ ...base, tldr })).toEqual({ ...base, tldr });
    expect(
      parseProjectRecord({
        ...base,
        tldr: { paragraph: 'Ships the ledger sync.', lastAttempt: 'failed' },
      }),
    ).toEqual({ ...base, tldr });
    expect(parseProjectRecord({ ...base, tldr: { paragraph: null } })).toEqual({
      ...base,
      tldr: { paragraph: null },
    });
    expect(parseProjectRecord({ ...base, tldrUpdating: true })).toEqual(base);
    for (const tldrValue of [
      'text',
      7,
      [],
      { paragraph: 7 },
      { paragraph: 7, lastAttempt: 'failed' },
    ]) {
      expect(parseProjectRecord({ ...base, tldr: tldrValue })).toEqual(base);
    }

    const session = {
      id: 's_1',
      path: '/pi/s_1.jsonl',
      workingDirectory: '/proj',
      projectId: 'p_1',
      title: 'Session s_1',
      modifiedAt: '2025-01-02T00:00:00.000Z',
      archived: false,
    };
    expect(
      parseCatalogSnapshot({
        projects: [{ ...base, tldr: { paragraph: 7, lastAttempt: 'succeeded' } }],
        sessions: [session],
        focusedSessionId: null,
        selectedProjectId: null,
        lastWorkingDirectory: null,
      }),
    ).toEqual({
      projects: [base],
      sessions: [session],
      focusedSessionId: null,
      selectedProjectId: null,
      lastWorkingDirectory: null,
    });
  });

  it('validates suggested branch, directory inspection and set-directory payloads', () => {
    expect(parseSuggestedProjectBranchRequest({})).toEqual({});
    expect(parseSuggestedProjectBranchRequest({ directory: '/proj/' })).toEqual({
      directory: '/proj',
    });
    expect(parseSuggestedProjectBranchRequest({ directory: '' })).toBeNull();
    expect(parseSuggestedProjectBranch('feat/teal-kyoto-otter')).toBe('feat/teal-kyoto-otter');
    expect(parseSuggestedProjectBranch('main')).toBeNull();

    expect(parseInspectProjectDirectoryRequest({})).toEqual({});
    expect(parseInspectProjectDirectoryRequest({ directory: '/proj' })).toEqual({
      directory: '/proj',
    });
    expect(parseInspectProjectDirectoryRequest({ directory: 7 })).toBeNull();

    expect(
      parseProjectDirectoryInspection({ ok: true, directory: '/proj', repos: ['alpha', 'beta'] }),
    ).toEqual({ ok: true, directory: '/proj', repos: ['alpha', 'beta'] });
    expect(
      parseProjectDirectoryInspection({ ok: false, error: 'Choose an existing directory.' }),
    ).toEqual({ ok: false, error: 'Choose an existing directory.' });
    expect(
      parseProjectDirectoryInspection({ ok: true, directory: '/proj', repos: [1] }),
    ).toBeNull();

    expect(parseSetProjectDirectoryRequest({ projectId: 'p_1', directory: '/proj/' })).toEqual({
      projectId: 'p_1',
      directory: '/proj',
    });
    expect(parseSetProjectDirectoryRequest({ projectId: '', directory: '/proj' })).toBeNull();
  });

  it('validates Project repos request and snapshot payloads', () => {
    expect(parseProjectReposRequest({ projectId: 'p_1' })).toEqual({ projectId: 'p_1' });
    expect(parseProjectReposRequest({ projectId: '' })).toBeNull();
    const snapshot = {
      projectId: 'p_1',
      branch: 'feat/teal-kyoto-otter',
      directory: '/proj',
      repos: [
        {
          name: 'alpha',
          relativePath: 'alpha',
          conflict: false,
          pullRequests: [
            {
              number: 1,
              title: 'PR',
              draft: true,
              state: 'open' as const,
              url: 'https://github.com/acme/alpha/pull/1',
              headRefName: 'feat/teal-kyoto-otter',
              baseRefName: 'main',
              updatedAt: '2025-01-02T00:00:00.000Z',
            },
          ],
        },
      ],
      pullRequestsUnavailable: false,
    };
    expect(parseProjectReposSnapshot(snapshot)).toEqual(snapshot);
    expect(parseProjectReposSnapshot({ ...snapshot, repos: [{ name: 'alpha' }] })).toBeNull();
    expect(parseProjectReposSnapshot({ ...snapshot, branch: 7 })).toBeNull();
  });
});
