import type { ProjectRecord } from '../shared/project';
import type { ProjectReposSnapshot } from '../shared/project-repos';
import {
  buildProjectTldrWriterPrompt,
  cancelProjectTldr,
  idleProjectTldrCoordinatorState,
  projectTldrRefreshRequestForTurn,
  requestProjectTldrRefresh,
  settleProjectTldrWriter,
  validateProjectTldrParagraph,
} from '../shared/project-tldr';
import type {
  ProjectTldrCoordinatorState,
  ProjectTldrRecord,
  ProjectTldrTurnReport,
  ProjectTldrWriter,
  ProjectTldrWriterOutcome,
} from '../shared/project-tldr';

export const DEFAULT_PROJECT_TLDR_TIMEOUT_MS = 60_000;

export interface ProjectTldrWriterRunRequest {
  readonly projectId: string;
  readonly cwd: string | null;
  readonly prompt: string;
  readonly signal: AbortSignal;
}

export type ProjectTldrWriterRunner = (request: ProjectTldrWriterRunRequest) => Promise<string>;

export interface ProjectTldrCoordinatorOptions {
  readonly getProject: (projectId: string) => ProjectRecord | undefined;
  readonly setTldrRecord: (projectId: string, record: ProjectTldrRecord) => void;
  readonly onTransition: (projectId: string, updating: boolean) => void;
  readonly readRepos: (project: ProjectRecord) => Promise<ProjectReposSnapshot | null>;
  readonly runWriter: ProjectTldrWriterRunner;
  readonly timeoutMs?: number;
}

export interface ProjectTldrCoordinator {
  handleTurnComplete(projectId: string, report: ProjectTldrTurnReport): void;
  requestRefresh(projectId: string, brief?: string | null): void;
  cancel(projectId: string): void;
  cancelAll(): void;
}

interface ActiveWriterRun {
  readonly token: number;
  readonly controller: AbortController;
  timer: ReturnType<typeof setTimeout> | null;
  settled: boolean;
  cancelled: boolean;
}

export function createProjectTldrCoordinator(
  options: ProjectTldrCoordinatorOptions,
): ProjectTldrCoordinator {
  const timeoutMs = options.timeoutMs ?? DEFAULT_PROJECT_TLDR_TIMEOUT_MS;
  const states = new Map<string, ProjectTldrCoordinatorState>();
  const activeRuns = new Map<string, ActiveWriterRun>();

  const runInactive = (run: ActiveWriterRun): boolean =>
    run.settled || run.cancelled || run.controller.signal.aborted;

  const clearRunTimer = (run: ActiveWriterRun): void => {
    if (run.timer !== null) {
      clearTimeout(run.timer);
      run.timer = null;
    }
  };

  const stateFor = (project: ProjectRecord): ProjectTldrCoordinatorState =>
    states.get(project.id) ?? idleProjectTldrCoordinatorState(project.tldr ?? null);

  const settle = (
    projectId: string,
    run: ActiveWriterRun,
    outcome: ProjectTldrWriterOutcome,
  ): void => {
    if (run.settled) {
      return;
    }
    run.settled = true;
    clearRunTimer(run);
    if (activeRuns.get(projectId) === run) {
      activeRuns.delete(projectId);
    }
    const current = states.get(projectId);
    if (current === undefined) {
      return;
    }
    const transition = settleProjectTldrWriter(current, outcome);
    states.set(projectId, transition.state);
    if (transition.recordChanged && transition.state.record !== null) {
      options.setTldrRecord(projectId, transition.state.record);
    }
    if (transition.started !== null) {
      options.onTransition(projectId, true);
      startWriter(projectId, transition.started);
    } else {
      options.onTransition(projectId, false);
    }
  };

  const cancelState = (projectId: string): void => {
    const current = states.get(projectId);
    if (current === undefined) {
      return;
    }
    const next = cancelProjectTldr(current);
    if (next === current) {
      return;
    }
    states.set(projectId, next);
    options.onTransition(projectId, false);
  };

  const cancelRun = (projectId: string, run: ActiveWriterRun): void => {
    run.cancelled = true;
    clearRunTimer(run);
    run.controller.abort();
    if (activeRuns.get(projectId) === run) {
      activeRuns.delete(projectId);
    }
    cancelState(projectId);
  };

  const launchWriter = async (
    projectId: string,
    writer: ProjectTldrWriter,
    run: ActiveWriterRun,
  ): Promise<void> => {
    const project = options.getProject(projectId);
    if (project === undefined || project.archived) {
      if (run.settled || run.cancelled) {
        return;
      }
      cancelRun(projectId, run);
      return;
    }
    let repos: ProjectReposSnapshot | null = null;
    try {
      repos = await options.readRepos(project);
    } catch {
      repos = null;
    }
    if (runInactive(run)) {
      return;
    }
    const current = states.get(projectId);
    const existingTldr = current?.record?.paragraph ?? project.tldr?.paragraph ?? null;
    const prompt = buildProjectTldrWriterPrompt({
      projectName: project.name,
      directory: project.directory,
      branch: project.branch,
      note: project.notes,
      existingTldr,
      brief: writer.brief,
      repos,
    });
    let raw: string;
    try {
      raw = await options.runWriter({
        projectId,
        cwd: project.directory,
        prompt,
        signal: run.controller.signal,
      });
    } catch {
      if (runInactive(run)) {
        return;
      }
      settle(projectId, run, { token: writer.token, outcome: 'failed' });
      return;
    }
    if (runInactive(run)) {
      return;
    }
    const paragraph = validateProjectTldrParagraph(raw);
    if (paragraph === null) {
      settle(projectId, run, { token: writer.token, outcome: 'failed' });
      return;
    }
    settle(projectId, run, { token: writer.token, outcome: 'succeeded', paragraph });
  };

  const startWriter = (projectId: string, writer: ProjectTldrWriter): void => {
    const controller = new AbortController();
    const run: ActiveWriterRun = {
      token: writer.token,
      controller,
      timer: null,
      settled: false,
      cancelled: false,
    };
    activeRuns.set(projectId, run);
    if (timeoutMs > 0) {
      run.timer = setTimeout(() => {
        run.timer = null;
        if (run.settled || run.cancelled) {
          return;
        }
        controller.abort();
        settle(projectId, run, { token: writer.token, outcome: 'failed' });
      }, timeoutMs);
      run.timer.unref();
    }
    void launchWriter(projectId, writer, run);
  };

  const requestRefresh = (projectId: string, brief?: string | null): void => {
    const project = options.getProject(projectId);
    if (project === undefined || project.archived) {
      return;
    }
    const transition = requestProjectTldrRefresh(stateFor(project), brief);
    states.set(projectId, transition.state);
    if (transition.started !== null) {
      options.onTransition(projectId, true);
      startWriter(projectId, transition.started);
    }
  };

  const cancel = (projectId: string): void => {
    const run = activeRuns.get(projectId);
    if (run === undefined) {
      cancelState(projectId);
      return;
    }
    if (run.settled || run.cancelled) {
      activeRuns.delete(projectId);
      cancelState(projectId);
      return;
    }
    cancelRun(projectId, run);
  };

  return {
    handleTurnComplete(projectId, report) {
      const project = options.getProject(projectId);
      if (project === undefined || project.archived) {
        return;
      }
      const request = projectTldrRefreshRequestForTurn(stateFor(project).record, report);
      if (request === null) {
        return;
      }
      requestRefresh(projectId, request.brief);
    },
    requestRefresh,
    cancel,
    cancelAll() {
      const projectIds = new Set<string>([...states.keys(), ...activeRuns.keys()]);
      for (const projectId of projectIds) {
        cancel(projectId);
      }
    },
  };
}
