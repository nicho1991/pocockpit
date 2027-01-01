import { projectNoteAriaLabel } from './project-note';
import { projectTldrView } from './project-tldr';
import type { ProjectTldrView } from './project-tldr';
import { normalizeProjectDirectory } from './project';
import type { ProjectRecord } from './project';
import { pullRequestStatus } from './project-repos';
import type { ProjectPullRequest, ProjectRepoState, ProjectReposSnapshot } from './project-repos';

export const PROJECT_OVERVIEW_NOTE_HEADING = 'Project Note';
export const PROJECT_OVERVIEW_NOTE_META = 'Editable';
export const PROJECT_OVERVIEW_NOTE_PLACEHOLDER = 'Add a note for this Project…';
export const PROJECT_OVERVIEW_REPOSITORIES_HEADING = 'Repositories';
export const PROJECT_OVERVIEW_DIRECTORY_LABEL = 'Project Directory';
export const PROJECT_OVERVIEW_BRANCH_COPY_LABEL = 'Copy';
export const PROJECT_OVERVIEW_BRANCH_COPIED_LABEL = 'Copied';
export const PROJECT_OVERVIEW_BRANCH_COPY_TITLE = 'Copy Project Branch';
export const PROJECT_OVERVIEW_BRANCH_ARROW = '→';
export const PROJECT_OVERVIEW_REPOSITORIES_EMPTY =
  'No git repositories found in this Project Directory.';
export const PROJECT_OVERVIEW_REPOSITORIES_LOADING = 'Loading repositories…';
export const PROJECT_OVERVIEW_NO_PULL_REQUEST = 'No Pull Request yet';
export const PROJECT_OVERVIEW_PULL_REQUESTS_UNAVAILABLE =
  'Pull Requests unavailable. Check that gh is installed and signed in.';
export const PROJECT_OVERVIEW_CONFLICT_BADGE = 'Conflict';
export const PROJECT_OVERVIEW_SET_DIRECTORY_LABEL = 'Set Project Directory…';
export const PROJECT_OVERVIEW_COPY_FLASH_MS = 1200;
export const PROJECT_OVERVIEW_PR_STATUS_LABELS = {
  draft: 'Draft',
  ready: 'Ready',
  merged: 'Merged',
} as const;

export type ProjectOverviewPrStatus = keyof typeof PROJECT_OVERVIEW_PR_STATUS_LABELS;

export function projectOverviewConflictTitle(branch: string): string {
  return `Branch ${branch} already exists in this repo.`;
}

export function projectOverviewConflictBody(repoName: string): string {
  return `The Project Branch was not created in ${repoName} and no Pull Request exists here. Rename or delete the existing branch, then retry.`;
}

export function projectOverviewPrLinkLabel(number: number): string {
  return `Pull Request #${String(number)}`;
}

export function projectOverviewPrNumberLabel(number: number): string {
  return `#${String(number)}`;
}

export function projectOverviewUpdatedLabel(updatedAt: string, now: Date): string {
  const timestamp = Date.parse(updatedAt);
  if (!Number.isFinite(timestamp)) {
    return 'Updated recently';
  }
  const elapsedMinutes = Math.max(0, Math.floor((now.getTime() - timestamp) / 60_000));
  if (elapsedMinutes < 1) {
    return 'Updated just now';
  }
  if (elapsedMinutes < 60) {
    return `Updated ${String(elapsedMinutes)}m ago`;
  }
  const elapsedHours = Math.floor(elapsedMinutes / 60);
  if (elapsedHours < 24) {
    return `Updated ${String(elapsedHours)}h ago`;
  }
  return `Updated ${String(Math.floor(elapsedHours / 24))}d ago`;
}

function conflictBadgeLabel(count: number): string {
  return `${String(count)} ${count === 1 ? 'conflict' : 'conflicts'}`;
}

function repositoriesMeta(
  repoCount: number,
  openCount: number,
  conflictCount: number,
  mergedCount: number,
): string {
  const parts = [
    `${String(repoCount)} ${repoCount === 1 ? 'repository' : 'repositories'}`,
    `${String(openCount)} open`,
  ];
  if (conflictCount > 0) {
    parts.push(conflictBadgeLabel(conflictCount));
  }
  parts.push(`${String(mergedCount)} merged`);
  return parts.join(' · ');
}

export interface ProjectOverviewIdentity {
  readonly name: string;
  readonly branch: string | null;
  readonly directoryLabel: string;
  readonly directory: string | null;
  readonly copyLabel: string;
  readonly copiedLabel: string;
  readonly copyTitle: string;
  readonly conflictCount: number;
  readonly conflictBadge: string | null;
  readonly setDirectoryAction: string | null;
}

export interface ProjectOverviewNote {
  readonly heading: string;
  readonly meta: string;
  readonly placeholder: string;
  readonly ariaLabel: string;
  readonly value: string;
}

export interface ProjectOverviewPullRequestCard {
  readonly kind: 'pull-request';
  readonly repoName: string;
  readonly status: ProjectOverviewPrStatus;
  readonly badgeLabel: string;
  readonly muted: boolean;
  readonly title: string;
  readonly numberLabel: string;
  readonly branchHead: string;
  readonly branchArrow: string;
  readonly branchBase: string;
  readonly updatedLabel: string;
  readonly linkLabel: string;
  readonly url: string;
  readonly pullRequestNumber: number;
}

export interface ProjectOverviewConflictCard {
  readonly kind: 'conflict';
  readonly repoName: string;
  readonly badgeLabel: string;
  readonly title: string;
  readonly body: string;
  readonly muted: boolean;
}

export interface ProjectOverviewNoPullRequestCard {
  readonly kind: 'no-pull-request';
  readonly repoName: string;
  readonly message: string;
  readonly muted: boolean;
}

export type ProjectOverviewCard =
  ProjectOverviewPullRequestCard | ProjectOverviewConflictCard | ProjectOverviewNoPullRequestCard;

export interface ProjectOverviewRepositories {
  readonly heading: string;
  readonly meta: string;
  readonly loading: boolean;
  readonly cards: readonly ProjectOverviewCard[];
  readonly emptyMessage: string | null;
  readonly unavailableMessage: string | null;
}

export interface ProjectOverviewView {
  readonly legacy: boolean;
  readonly identity: ProjectOverviewIdentity;
  readonly tldr: ProjectTldrView;
  readonly note: ProjectOverviewNote;
  readonly repositories: ProjectOverviewRepositories | null;
}

export interface ProjectOverviewOptions {
  readonly now?: Date;
}

function pullRequestCard(
  repo: ProjectRepoState,
  pullRequest: ProjectPullRequest,
  now: Date,
): ProjectOverviewPullRequestCard {
  const status = pullRequestStatus(pullRequest);
  return {
    kind: 'pull-request',
    repoName: repo.name,
    status,
    badgeLabel: PROJECT_OVERVIEW_PR_STATUS_LABELS[status],
    muted: status === 'merged',
    title: pullRequest.title,
    numberLabel: projectOverviewPrNumberLabel(pullRequest.number),
    branchHead: pullRequest.headRefName,
    branchArrow: PROJECT_OVERVIEW_BRANCH_ARROW,
    branchBase: pullRequest.baseRefName,
    updatedLabel: projectOverviewUpdatedLabel(pullRequest.updatedAt, now),
    linkLabel: projectOverviewPrLinkLabel(pullRequest.number),
    url: pullRequest.url,
    pullRequestNumber: pullRequest.number,
  };
}

function conflictCard(repo: ProjectRepoState, branch: string): ProjectOverviewConflictCard {
  return {
    kind: 'conflict',
    repoName: repo.name,
    badgeLabel: PROJECT_OVERVIEW_CONFLICT_BADGE,
    title: projectOverviewConflictTitle(branch),
    body: projectOverviewConflictBody(repo.name),
    muted: false,
  };
}

function noPullRequestCard(repo: ProjectRepoState): ProjectOverviewNoPullRequestCard {
  return {
    kind: 'no-pull-request',
    repoName: repo.name,
    message: PROJECT_OVERVIEW_NO_PULL_REQUEST,
    muted: true,
  };
}

function buildRepositories(
  snapshot: ProjectReposSnapshot | null,
  branch: string,
  now: Date,
): ProjectOverviewRepositories {
  const repos = snapshot?.repos ?? [];
  const unavailable = snapshot?.pullRequestsUnavailable === true;
  const ordered: {
    readonly tier: number;
    readonly order: number;
    readonly card: ProjectOverviewCard;
  }[] = [];
  let order = 0;
  let openCount = 0;
  let mergedCount = 0;
  let conflictCount = 0;
  for (const repo of repos) {
    if (repo.conflict) {
      conflictCount += 1;
      ordered.push({ tier: 1, order: order++, card: conflictCard(repo, branch) });
      continue;
    }
    if (unavailable) {
      continue;
    }
    if (repo.pullRequests.length === 0) {
      ordered.push({ tier: 2, order: order++, card: noPullRequestCard(repo) });
      continue;
    }
    for (const pullRequest of repo.pullRequests) {
      const status = pullRequestStatus(pullRequest);
      if (status === 'merged') {
        mergedCount += 1;
      } else {
        openCount += 1;
      }
      ordered.push({
        tier: status === 'merged' ? 2 : 0,
        order: order++,
        card: pullRequestCard(repo, pullRequest, now),
      });
    }
  }
  ordered.sort((a, b) => (a.tier !== b.tier ? a.tier - b.tier : a.order - b.order));
  const loading = snapshot === null;
  const emptyMessage = !loading && repos.length === 0 ? PROJECT_OVERVIEW_REPOSITORIES_EMPTY : null;
  return {
    heading: PROJECT_OVERVIEW_REPOSITORIES_HEADING,
    meta: loading ? '' : repositoriesMeta(repos.length, openCount, conflictCount, mergedCount),
    loading,
    cards: ordered.map((entry) => entry.card),
    emptyMessage,
    unavailableMessage: unavailable ? PROJECT_OVERVIEW_PULL_REQUESTS_UNAVAILABLE : null,
  };
}

export function projectOverviewView(
  project: ProjectRecord,
  snapshot: ProjectReposSnapshot | null = null,
  options: ProjectOverviewOptions = {},
): ProjectOverviewView {
  const now = options.now ?? new Date();
  const directory = normalizeProjectDirectory(project.directory);
  const branch =
    typeof project.branch === 'string' && project.branch.trim().length > 0
      ? project.branch.trim()
      : null;
  const legacy = directory === null || branch === null;
  const conflictCount = legacy ? 0 : (snapshot?.repos.filter((repo) => repo.conflict).length ?? 0);
  const identity: ProjectOverviewIdentity = {
    name: project.name,
    branch: legacy ? null : branch,
    directoryLabel: PROJECT_OVERVIEW_DIRECTORY_LABEL,
    directory,
    copyLabel: PROJECT_OVERVIEW_BRANCH_COPY_LABEL,
    copiedLabel: PROJECT_OVERVIEW_BRANCH_COPIED_LABEL,
    copyTitle: PROJECT_OVERVIEW_BRANCH_COPY_TITLE,
    conflictCount,
    conflictBadge: conflictCount > 0 ? conflictBadgeLabel(conflictCount) : null,
    setDirectoryAction: legacy ? PROJECT_OVERVIEW_SET_DIRECTORY_LABEL : null,
  };
  const note: ProjectOverviewNote = {
    heading: PROJECT_OVERVIEW_NOTE_HEADING,
    meta: PROJECT_OVERVIEW_NOTE_META,
    placeholder: PROJECT_OVERVIEW_NOTE_PLACEHOLDER,
    ariaLabel: projectNoteAriaLabel(project.name),
    value: project.notes,
  };
  return {
    legacy,
    identity,
    tldr: projectTldrView(project.tldr, project.tldrUpdating === true),
    note,
    repositories: legacy ? null : buildRepositories(snapshot, branch, now),
  };
}
