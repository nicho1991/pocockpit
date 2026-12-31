import type { CommandResult } from '../../src/main/project-repos';
import type { ProjectPullRequest } from '../../src/shared/project-repos';

export function okCommandResult(stdout: string): CommandResult {
  return { ok: true, stdout, stderr: '', missing: false };
}

export function projectPullRequestFixture(
  overrides: Partial<ProjectPullRequest> = {},
): ProjectPullRequest {
  return {
    number: 142,
    title: 'Add payouts',
    draft: false,
    state: 'open',
    url: 'https://github.com/acme/stripe_tax/pull/142',
    headRefName: 'feat/teal-kyoto-otter',
    baseRefName: 'main',
    updatedAt: '2025-01-02T00:00:00.000Z',
    ...overrides,
  };
}
