export type PullRequestStatus = 'draft' | 'ready' | 'merged';

export interface ProjectPullRequest {
  readonly number: number;
  readonly title: string;
  readonly draft: boolean;
  readonly state: 'open' | 'merged' | 'closed';
  readonly url: string;
  readonly headRefName: string;
  readonly baseRefName: string;
  readonly updatedAt: string;
}

export interface ProjectRepoState {
  readonly name: string;
  readonly relativePath: string;
  readonly conflict: boolean;
  readonly pullRequests: readonly ProjectPullRequest[];
}

export interface ProjectReposSnapshot {
  readonly projectId: string;
  readonly branch: string | null;
  readonly directory: string | null;
  readonly repos: readonly ProjectRepoState[];
  readonly pullRequestsUnavailable: boolean;
}

export function pullRequestStatus(pullRequest: ProjectPullRequest): PullRequestStatus {
  if (pullRequest.state !== 'open') {
    return 'merged';
  }
  return pullRequest.draft ? 'draft' : 'ready';
}
