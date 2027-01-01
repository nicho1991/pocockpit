import { describe, expect, it } from 'vitest';

import {
  PROJECT_OVERVIEW_BRANCH_ARROW,
  PROJECT_OVERVIEW_BRANCH_COPIED_LABEL,
  PROJECT_OVERVIEW_BRANCH_COPY_LABEL,
  PROJECT_OVERVIEW_BRANCH_COPY_TITLE,
  PROJECT_OVERVIEW_CONFLICT_BADGE,
  PROJECT_OVERVIEW_DIRECTORY_LABEL,
  PROJECT_OVERVIEW_NO_PULL_REQUEST,
  PROJECT_OVERVIEW_NOTE_HEADING,
  PROJECT_OVERVIEW_NOTE_META,
  PROJECT_OVERVIEW_NOTE_PLACEHOLDER,
  PROJECT_OVERVIEW_PR_STATUS_LABELS,
  PROJECT_OVERVIEW_PULL_REQUESTS_UNAVAILABLE,
  PROJECT_OVERVIEW_REPOSITORIES_EMPTY,
  PROJECT_OVERVIEW_REPOSITORIES_HEADING,
  PROJECT_OVERVIEW_SET_DIRECTORY_LABEL,
  projectOverviewConflictBody,
  projectOverviewConflictTitle,
  projectOverviewPrLinkLabel,
  projectOverviewPrNumberLabel,
  projectOverviewView,
} from '../src/shared/project-overview';
import type { ProjectRecord } from '../src/shared/project';
import type {
  ProjectPullRequest,
  ProjectRepoState,
  ProjectReposSnapshot,
} from '../src/shared/project-repos';
import { projectPullRequestFixture } from './helpers/project-repos';

function pr(overrides: Partial<ProjectPullRequest> = {}): ProjectPullRequest {
  return projectPullRequestFixture({
    title: 'Payout reconciliation',
    draft: true,
    updatedAt: '2025-01-02T10:00:00.000Z',
    ...overrides,
  });
}

const NOW = new Date('2025-01-02T12:00:00.000Z');

const project: ProjectRecord = {
  id: 'p_acme',
  name: 'Payout reconciliation',
  notes: 'Remember the payout freeze.',
  archived: false,
  directory: '/home/nicholas/workspace/payout-reconciliation',
  branch: 'feat/teal-kyoto-otter',
  initialRepoPaths: ['admin_console', 'billing_api', 'stripe_tax'],
};

function repo(overrides: Partial<ProjectRepoState> & { readonly name: string }): ProjectRepoState {
  return {
    relativePath: overrides.name,
    conflict: false,
    pullRequests: [],
    ...overrides,
  };
}

function snapshot(
  repos: readonly ProjectRepoState[],
  pullRequestsUnavailable = false,
): ProjectReposSnapshot {
  return {
    projectId: project.id,
    branch: project.branch,
    directory: project.directory,
    repos,
    pullRequestsUnavailable,
  };
}

const NORMAL_REPOS: readonly ProjectRepoState[] = [
  repo({
    name: 'stripe_tax',
    pullRequests: [pr({ number: 142, draft: true, updatedAt: '2025-01-02T10:00:00.000Z' })],
  }),
  repo({
    name: 'admin_console',
    pullRequests: [
      pr({
        number: 117,
        draft: false,
        url: 'https://github.com/acme/admin_console/pull/117',
        updatedAt: '2025-01-02T11:20:00.000Z',
      }),
    ],
  }),
  repo({
    name: 'billing_api',
    pullRequests: [
      pr({
        number: 88,
        draft: false,
        state: 'merged',
        url: 'https://github.com/acme/billing_api/pull/88',
        updatedAt: '2024-12-30T12:00:00.000Z',
      }),
    ],
  }),
];

describe('Project Overview exact copy constants', () => {
  it('matches the settled Overview copy', () => {
    expect(PROJECT_OVERVIEW_NOTE_HEADING).toBe('Project Note');
    expect(PROJECT_OVERVIEW_NOTE_META).toBe('Editable');
    expect(PROJECT_OVERVIEW_NOTE_PLACEHOLDER).toBe('Add a note for this Project…');
    expect(PROJECT_OVERVIEW_REPOSITORIES_HEADING).toBe('Repositories');
    expect(PROJECT_OVERVIEW_DIRECTORY_LABEL).toBe('Project Directory');
    expect(PROJECT_OVERVIEW_BRANCH_COPY_LABEL).toBe('Copy');
    expect(PROJECT_OVERVIEW_BRANCH_COPIED_LABEL).toBe('Copied');
    expect(PROJECT_OVERVIEW_BRANCH_COPY_TITLE).toBe('Copy Project Branch');
    expect(PROJECT_OVERVIEW_BRANCH_ARROW).toBe('→');
    expect(PROJECT_OVERVIEW_REPOSITORIES_EMPTY).toBe(
      'No git repositories found in this Project Directory.',
    );
    expect(PROJECT_OVERVIEW_NO_PULL_REQUEST).toBe('No Pull Request yet');
    expect(PROJECT_OVERVIEW_PULL_REQUESTS_UNAVAILABLE).toBe(
      'Pull Requests unavailable. Check that gh is installed and signed in.',
    );
    expect(PROJECT_OVERVIEW_CONFLICT_BADGE).toBe('Conflict');
    expect(PROJECT_OVERVIEW_SET_DIRECTORY_LABEL).toBe('Set Project Directory…');
    expect(PROJECT_OVERVIEW_PR_STATUS_LABELS).toEqual({
      draft: 'Draft',
      ready: 'Ready',
      merged: 'Merged',
    });
    expect(projectOverviewConflictTitle('feat/teal-kyoto-otter')).toBe(
      'Branch feat/teal-kyoto-otter already exists in this repo.',
    );
    expect(projectOverviewConflictBody('desktop_timer')).toBe(
      'The Project Branch was not created in desktop_timer and no Pull Request exists here. Rename or delete the existing branch, then retry.',
    );
    expect(projectOverviewPrLinkLabel(142)).toBe('Pull Request #142');
    expect(projectOverviewPrNumberLabel(142)).toBe('#142');
  });
});

describe('Project Overview normal state', () => {
  it('builds identity, editable note and repositories in document order', () => {
    const view = projectOverviewView(project, snapshot(NORMAL_REPOS), { now: NOW });

    expect(view.legacy).toBe(false);
    expect(view.identity).toEqual({
      name: 'Payout reconciliation',
      branch: 'feat/teal-kyoto-otter',
      directoryLabel: 'Project Directory',
      directory: '/home/nicholas/workspace/payout-reconciliation',
      copyLabel: 'Copy',
      copiedLabel: 'Copied',
      copyTitle: 'Copy Project Branch',
      conflictCount: 0,
      conflictBadge: null,
      setDirectoryAction: null,
    });
    expect(view.note).toEqual({
      heading: 'Project Note',
      meta: 'Editable',
      placeholder: 'Add a note for this Project…',
      ariaLabel: 'Project Note for Payout reconciliation',
      value: 'Remember the payout freeze.',
    });
    expect(view.repositories?.heading).toBe('Repositories');
    expect(view.repositories?.meta).toBe('3 repositories · 2 open · 1 merged');
    expect(view.repositories?.emptyMessage).toBeNull();
    expect(view.repositories?.unavailableMessage).toBeNull();
  });

  it('orders open cards first, then merged/closed muted, with PR card data and external link URL', () => {
    const view = projectOverviewView(project, snapshot(NORMAL_REPOS), { now: NOW });
    const cards = view.repositories?.cards ?? [];

    expect(cards.map((card) => [card.kind, card.repoName])).toEqual([
      ['pull-request', 'stripe_tax'],
      ['pull-request', 'admin_console'],
      ['pull-request', 'billing_api'],
    ]);
    expect(cards[0]).toEqual({
      kind: 'pull-request',
      repoName: 'stripe_tax',
      status: 'draft',
      badgeLabel: 'Draft',
      muted: false,
      title: 'Payout reconciliation',
      numberLabel: '#142',
      branchHead: 'feat/teal-kyoto-otter',
      branchArrow: '→',
      branchBase: 'main',
      updatedLabel: 'Updated 2h ago',
      linkLabel: 'Pull Request #142',
      url: 'https://github.com/acme/stripe_tax/pull/142',
      pullRequestNumber: 142,
    });
    expect(cards[1]).toMatchObject({
      repoName: 'admin_console',
      status: 'ready',
      badgeLabel: 'Ready',
      muted: false,
      updatedLabel: 'Updated 40m ago',
      linkLabel: 'Pull Request #117',
      url: 'https://github.com/acme/admin_console/pull/117',
    });
    expect(cards[2]).toMatchObject({
      repoName: 'billing_api',
      status: 'merged',
      badgeLabel: 'Merged',
      muted: true,
      updatedLabel: 'Updated 3d ago',
      linkLabel: 'Pull Request #88',
      url: 'https://github.com/acme/billing_api/pull/88',
    });
  });

  it('renders merged and closed PRs muted and treats a closed PR as Merged', () => {
    const repos = [
      repo({
        name: 'billing_api',
        pullRequests: [pr({ number: 88, state: 'closed', draft: false })],
      }),
    ];
    const view = projectOverviewView(project, snapshot(repos), { now: NOW });
    expect(view.repositories?.meta).toBe('1 repository · 0 open · 1 merged');
    expect(view.repositories?.cards[0]).toMatchObject({
      kind: 'pull-request',
      status: 'merged',
      badgeLabel: 'Merged',
      muted: true,
    });
  });

  it('renders a muted no-PR card for a repo without a Project Pull Request, after open cards', () => {
    const repos = [
      repo({ name: 'fresh_repo' }),
      repo({
        name: 'stripe_tax',
        pullRequests: [pr()],
      }),
    ];
    const view = projectOverviewView(project, snapshot(repos), { now: NOW });
    expect(view.repositories?.meta).toBe('2 repositories · 1 open · 0 merged');
    expect(view.repositories?.cards.map((card) => [card.kind, card.repoName])).toEqual([
      ['pull-request', 'stripe_tax'],
      ['no-pull-request', 'fresh_repo'],
    ]);
    expect(view.repositories?.cards[1]).toEqual({
      kind: 'no-pull-request',
      repoName: 'fresh_repo',
      message: 'No Pull Request yet',
      muted: true,
    });
  });
});

describe('Project Overview conflict state', () => {
  const conflictRepo = repo({ name: 'desktop_timer', conflict: true });

  it('shows the conflict badge, count and card between open and merged cards', () => {
    const repos = [
      ...NORMAL_REPOS.filter((entry) => entry.name !== 'billing_api'),
      conflictRepo,
      ...NORMAL_REPOS.filter((entry) => entry.name === 'billing_api'),
    ];
    const view = projectOverviewView(project, snapshot(repos), { now: NOW });

    expect(view.identity.conflictCount).toBe(1);
    expect(view.identity.conflictBadge).toBe('1 conflict');
    expect(view.repositories?.meta).toBe('4 repositories · 2 open · 1 conflict · 1 merged');
    expect(view.repositories?.cards.map((card) => [card.kind, card.repoName])).toEqual([
      ['pull-request', 'stripe_tax'],
      ['pull-request', 'admin_console'],
      ['conflict', 'desktop_timer'],
      ['pull-request', 'billing_api'],
    ]);
    expect(view.repositories?.cards[2]).toEqual({
      kind: 'conflict',
      repoName: 'desktop_timer',
      badgeLabel: 'Conflict',
      title: 'Branch feat/teal-kyoto-otter already exists in this repo.',
      body: 'The Project Branch was not created in desktop_timer and no Pull Request exists here. Rename or delete the existing branch, then retry.',
      muted: false,
    });
  });

  it('pluralizes conflicts in the identity badge and repositories meta', () => {
    const view = projectOverviewView(
      project,
      snapshot([conflictRepo, repo({ name: 'second_conflict', conflict: true })]),
      { now: NOW },
    );
    expect(view.identity.conflictCount).toBe(2);
    expect(view.identity.conflictBadge).toBe('2 conflicts');
    expect(view.repositories?.meta).toBe('2 repositories · 0 open · 2 conflicts · 0 merged');
  });

  it('clears the conflict badge when no repo has a conflict', () => {
    const view = projectOverviewView(project, snapshot([repo({ name: 'stripe_tax' })]), {
      now: NOW,
    });
    expect(view.identity.conflictCount).toBe(0);
    expect(view.identity.conflictBadge).toBeNull();
    expect(view.repositories?.meta).toBe('1 repository · 0 open · 0 merged');
  });
});

describe('Project Overview empty and unavailable states', () => {
  it('shows a neutral loading state instead of the empty message before the repo snapshot resolves', () => {
    const view = projectOverviewView(project, null, { now: NOW });
    expect(view.repositories).toMatchObject({
      heading: 'Repositories',
      meta: '',
      loading: true,
      cards: [],
      emptyMessage: null,
      unavailableMessage: null,
    });
  });

  it('shows the empty repositories message when no repos are discovered', () => {
    const view = projectOverviewView(project, snapshot([]), { now: NOW });
    expect(view.repositories).toMatchObject({
      heading: 'Repositories',
      meta: '0 repositories · 0 open · 0 merged',
      loading: false,
      cards: [],
      emptyMessage: 'No git repositories found in this Project Directory.',
      unavailableMessage: null,
    });
  });

  it('shows Pull Requests unavailable while keeping repositories and conflicts', () => {
    const repos = [
      repo({
        name: 'stripe_tax',
        pullRequests: [pr()],
      }),
      repo({ name: 'desktop_timer', conflict: true }),
    ];
    const view = projectOverviewView(project, snapshot(repos, true), { now: NOW });
    expect(view.repositories?.unavailableMessage).toBe(
      'Pull Requests unavailable. Check that gh is installed and signed in.',
    );
    expect(view.repositories?.meta).toBe('2 repositories · 0 open · 1 conflict · 0 merged');
    expect(view.repositories?.cards.map((card) => card.kind)).toEqual(['conflict']);
    expect(view.identity.conflictBadge).toBe('1 conflict');
    expect(view.identity.directory).toBe(project.directory);
    expect(view.note.value).toBe(project.notes);
  });
});

describe('Project Overview Project TLDR state', () => {
  const PARAGRAPH =
    'Payout reconciliation matches Stripe payouts against the internal ledger. Ledger diffs run on live payouts and the matching PR awaits review.';

  it('places the Project TLDR view between identity and Project Note', () => {
    const view = projectOverviewView(project, snapshot(NORMAL_REPOS), { now: NOW });
    expect(Object.keys(view)).toEqual(['legacy', 'identity', 'tldr', 'note', 'repositories']);
    expect(view.tldr).toEqual({
      state: 'missing',
      heading: 'TL;DR',
      paragraph: null,
      placeholder: 'No TL;DR yet.',
      status: null,
      statusLabel: null,
      showBand: true,
    });
  });

  it('projects ready, failed-with-prior, updating and first-update states from the Project record', () => {
    const ready: ProjectRecord = {
      ...project,
      tldr: { paragraph: PARAGRAPH, lastAttempt: 'succeeded' },
    };
    expect(projectOverviewView(ready, null, { now: NOW }).tldr).toEqual({
      state: 'ready',
      heading: 'TL;DR',
      paragraph: PARAGRAPH,
      placeholder: null,
      status: null,
      statusLabel: null,
      showBand: true,
    });

    const failed: ProjectRecord = {
      ...project,
      tldr: { paragraph: PARAGRAPH, lastAttempt: 'failed' },
    };
    expect(projectOverviewView(failed, null, { now: NOW }).tldr).toEqual({
      state: 'failedPrior',
      heading: 'TL;DR',
      paragraph: PARAGRAPH,
      placeholder: null,
      status: 'failed',
      statusLabel: "Couldn't update TLDR",
      showBand: true,
    });

    const updating: ProjectRecord = { ...ready, tldrUpdating: true };
    expect(projectOverviewView(updating, null, { now: NOW }).tldr).toEqual({
      state: 'updating',
      heading: 'TL;DR',
      paragraph: PARAGRAPH,
      placeholder: null,
      status: 'updating',
      statusLabel: 'Updating TLDR…',
      showBand: true,
    });

    const firstUpdate: ProjectRecord = { ...project, tldrUpdating: true };
    expect(projectOverviewView(firstUpdate, null, { now: NOW }).tldr).toEqual({
      state: 'firstUpdate',
      heading: 'TL;DR',
      paragraph: null,
      placeholder: null,
      status: 'updating',
      statusLabel: 'Updating TLDR…',
      showBand: false,
    });
  });

  it('collapses a failed attempt with no prior paragraph into missing', () => {
    const failedFirst: ProjectRecord = {
      ...project,
      tldr: { paragraph: null, lastAttempt: 'failed' },
    };
    expect(projectOverviewView(failedFirst, null, { now: NOW }).tldr).toMatchObject({
      state: 'missing',
      paragraph: null,
      placeholder: 'No TL;DR yet.',
      status: null,
      statusLabel: null,
      showBand: true,
    });
  });
});

describe('Project Overview legacy set-directory state', () => {
  const legacyProject: ProjectRecord = {
    id: 'p_legacy',
    name: 'Legacy Project',
    notes: 'Keep me',
    archived: false,
    directory: null,
    branch: null,
    initialRepoPaths: [],
  };

  it('shows the Project name and a Set Project Directory action without Repositories', () => {
    const view = projectOverviewView(legacyProject, null, { now: NOW });
    expect(view.legacy).toBe(true);
    expect(view.identity).toMatchObject({
      name: 'Legacy Project',
      branch: null,
      directory: null,
      directoryLabel: 'Project Directory',
      conflictCount: 0,
      conflictBadge: null,
      setDirectoryAction: 'Set Project Directory…',
    });
    expect(view.note.value).toBe('Keep me');
    expect(view.repositories).toBeNull();
  });
});
