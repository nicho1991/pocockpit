import { parseArtifact } from './artifact';
import type { Artifact } from './artifact';
import { parseConversationMeter, parseConversationRecord } from './conversation';
import type { ConversationMeter, ConversationRecord } from './conversation';
import { parseDraftCommands } from './draft-command';
import type { DraftCommand } from './draft-command';
import { isQueueIndex, isQueueKind } from './queue';
import type { QueueKind, SessionQueueState } from './queue';
import type { ProjectSummary } from './project';
import { QUESTIONNAIRE_MAX_QUESTIONS, parsePendingQuestionnaire } from './questionnaire';
import type { PendingQuestionnaire } from './questionnaire';
import {
  RETRO_FIX_MAX_LENGTH,
  RETRO_MAX_ITEMS,
  RETRO_REMARKS_MAX_LENGTH,
  parsePendingRetro,
  parseRetroAddition,
} from './retro';
import type { PendingRetro, RetroAddition } from './retro';
import { parseWorkerSandboxSnapshot } from './sandbox-agent';
import type { WorkerSandboxSnapshot } from './sandbox-agent';
import type { SkillPresentation } from './skills';

export interface WorkerTerminalSize {
  readonly cols: number;
  readonly rows: number;
}

export type MainToWorkerMessage =
  | {
      readonly type: 'start';
      readonly cwd: string;
      readonly resumeFile?: string;
      readonly sessionId?: string;
      readonly cols: number;
      readonly rows: number;
      readonly skillPreferences?: SkillPresentation;
    }
  | {
      readonly type: 'skills-presentation';
      readonly order: SkillPresentation['order'];
      readonly disabledSkills: readonly string[];
    }
  | { readonly type: 'input'; readonly data: string; readonly origin?: 'conversation' }
  | { readonly type: 'submit'; readonly text: string }
  | { readonly type: 'resize'; readonly cols: number; readonly rows: number }
  | {
      readonly type: 'remove-queued';
      readonly kind: QueueKind;
      readonly index: number;
      readonly text: string;
    }
  | { readonly type: 'rename'; readonly requestId: number; readonly name: string }
  | { readonly type: 'project-context'; readonly project: ProjectSummary | null }
  | {
      readonly type: 'projects-state-response';
      readonly requestId: number;
      readonly payload: string;
    }
  | {
      readonly type: 'project-notes-response';
      readonly requestId: number;
      readonly payload: string;
    }
  | {
      readonly type: 'project-tldr-response';
      readonly requestId: number;
      readonly payload: string;
    }
  | {
      readonly type: 'set-project-tldr-response';
      readonly requestId: number;
      readonly payload: string;
    }
  | { readonly type: 'sandbox-snapshot'; readonly snapshot: WorkerSandboxSnapshot }
  | {
      readonly type: 'questionnaire-resolve';
      readonly id: string;
      readonly outcome: 'Answered' | 'Dismissed';
      readonly answers?: readonly string[];
      readonly remarks?: string;
    }
  | {
      readonly type: 'retro-resolve';
      readonly id: string;
      readonly outcome: 'Dismissed';
    }
  | {
      readonly type: 'retro-resolve';
      readonly id: string;
      readonly outcome: 'Submitted';
      readonly fixes: readonly string[];
      readonly remarks: string;
    }
  | {
      readonly type: 'retro-resolve';
      readonly id: string;
      readonly outcome: 'Redone';
      readonly fixes: readonly string[];
      readonly remarks: string;
      readonly additions: readonly RetroAddition[];
    }
  | { readonly type: 'stop' };

export type StartWorkerMessage = Extract<MainToWorkerMessage, { readonly type: 'start' }>;

export type WorkerToMainMessage =
  | { readonly type: 'output'; readonly data: string }
  | {
      readonly type: 'ready';
      readonly sessionId?: string;
      readonly sessionFile?: string;
      readonly agentTempDir?: string;
    }
  | { readonly type: 'agent-temp'; readonly agentTempDir: string }
  | { readonly type: 'commands'; readonly commands: readonly DraftCommand[] }
  | { readonly type: 'transcript-appended'; readonly sessionFile?: string }
  | { readonly type: 'state'; readonly generating: boolean; readonly queue: SessionQueueState }
  | { readonly type: 'artifact'; readonly artifact: Artifact }
  | { readonly type: 'questionnaire-pending'; readonly pending: PendingQuestionnaire }
  | { readonly type: 'questionnaire-stale'; readonly id: string }
  | { readonly type: 'conversation-message'; readonly record: ConversationRecord }
  | { readonly type: 'conversation-stats'; readonly meter: ConversationMeter }
  | { readonly type: 'retro-pending'; readonly pending: PendingRetro }
  | { readonly type: 'retro-stale'; readonly id: string }
  | { readonly type: 'error'; readonly message: string }
  | { readonly type: 'rename-result'; readonly requestId: number; readonly ok: true }
  | {
      readonly type: 'projects-state-request';
      readonly requestId: number;
      readonly projectId?: string;
    }
  | { readonly type: 'project-notes-request'; readonly requestId: number }
  | { readonly type: 'project-tldr-request'; readonly requestId: number }
  | {
      readonly type: 'set-project-tldr-request';
      readonly requestId: number;
      readonly paragraph: string;
    }
  | {
      readonly type: 'rename-result';
      readonly requestId: number;
      readonly ok: false;
      readonly error: string;
    }
  | { readonly type: 'exited'; readonly code: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function parseProjectSummaryField(
  value: unknown,
): { readonly ok: true; readonly project: ProjectSummary | null } | { readonly ok: false } {
  if (value === null) {
    return { ok: true, project: null };
  }
  if (!isRecord(value)) {
    return { ok: false };
  }
  const id = value['id'];
  const name = value['name'];
  const archived = value['archived'];
  if (!isNonEmptyString(id) || !isNonEmptyString(name)) {
    return { ok: false };
  }
  if (archived !== undefined && typeof archived !== 'boolean') {
    return { ok: false };
  }
  const directory = value['directory'];
  const branch = value['branch'];
  if (!(directory === undefined || directory === null || typeof directory === 'string')) {
    return { ok: false };
  }
  if (!(branch === undefined || branch === null || typeof branch === 'string')) {
    return { ok: false };
  }
  return {
    ok: true,
    project: {
      id,
      name,
      archived: archived === true,
      directory: directory ?? null,
      branch: branch ?? null,
    },
  };
}

function parseSizeFields(
  record: Record<string, unknown>,
): { readonly cols: number; readonly rows: number } | null {
  const cols = record['cols'];
  const rows = record['rows'];
  return isPositiveInteger(cols) && isPositiveInteger(rows) ? { cols, rows } : null;
}

function parseSkillPresentationFields(record: Record<string, unknown>): SkillPresentation | null {
  const order = record['order'];
  if (order !== undefined && order !== 'skills' && order !== 'commands') {
    return null;
  }
  const rawDisabled = record['disabledSkills'];
  const disabledSkills: string[] = [];
  if (rawDisabled !== undefined) {
    if (!Array.isArray(rawDisabled)) {
      return null;
    }
    const seen = new Set<string>();
    for (const entry of rawDisabled) {
      if (typeof entry !== 'string') {
        return null;
      }
      const name = entry.trim();
      if (name.length === 0) {
        return null;
      }
      if (seen.has(name)) {
        continue;
      }
      seen.add(name);
      disabledSkills.push(name);
    }
  }
  return { order: order === 'commands' ? 'commands' : 'skills', disabledSkills };
}

export function parseMainToWorkerMessage(value: unknown): MainToWorkerMessage | null {
  if (!isRecord(value)) {
    return null;
  }
  const type = value['type'];
  if (type === 'start') {
    if ('initialPrompt' in value) {
      return null;
    }
    const cwd = value['cwd'];
    const resumeFile = value['resumeFile'];
    const sessionId = value['sessionId'];
    const rawSkillPreferences = value['skillPreferences'];
    const size = parseSizeFields(value);
    if (!isNonEmptyString(cwd) || size === null) {
      return null;
    }
    if (resumeFile !== undefined && !isNonEmptyString(resumeFile)) {
      return null;
    }
    if (sessionId !== undefined && !isNonEmptyString(sessionId)) {
      return null;
    }
    let skillPreferences: SkillPresentation | undefined;
    if (rawSkillPreferences !== undefined) {
      if (!isRecord(rawSkillPreferences)) {
        return null;
      }
      const parsed = parseSkillPresentationFields(rawSkillPreferences);
      if (parsed === null) {
        return null;
      }
      skillPreferences = parsed;
    }
    return {
      type: 'start',
      cwd,
      ...(resumeFile !== undefined ? { resumeFile } : {}),
      ...(sessionId !== undefined ? { sessionId } : {}),
      ...(skillPreferences !== undefined ? { skillPreferences } : {}),
      cols: size.cols,
      rows: size.rows,
    };
  }
  if (type === 'skills-presentation') {
    const parsed = parseSkillPresentationFields(value);
    return parsed === null
      ? null
      : {
          type: 'skills-presentation',
          order: parsed.order,
          disabledSkills: parsed.disabledSkills,
        };
  }
  if (type === 'input') {
    const data = value['data'];
    const origin = value['origin'];
    if (!isNonEmptyString(data)) {
      return null;
    }
    if (origin === undefined) {
      return { type: 'input', data };
    }
    return origin === 'conversation' ? { type: 'input', data, origin } : null;
  }
  if (type === 'submit') {
    const text = value['text'];
    return isNonEmptyString(text) ? { type: 'submit', text } : null;
  }
  if (type === 'resize') {
    const size = parseSizeFields(value);
    return size === null ? null : { type: 'resize', cols: size.cols, rows: size.rows };
  }
  if (type === 'remove-queued') {
    const kind = value['kind'];
    const index = value['index'];
    const text = value['text'];
    if (!isQueueKind(kind) || !isQueueIndex(index) || !isNonEmptyString(text)) {
      return null;
    }
    return { type: 'remove-queued', kind, index, text };
  }
  if (type === 'rename') {
    const requestId = value['requestId'];
    const name = value['name'];
    if (!isPositiveInteger(requestId) || !isNonEmptyString(name)) {
      return null;
    }
    return { type: 'rename', requestId, name };
  }
  if (type === 'project-context') {
    const parsed = parseProjectSummaryField(value['project']);
    return parsed.ok ? { type: 'project-context', project: parsed.project } : null;
  }
  if (type === 'projects-state-response') {
    const requestId = value['requestId'];
    const payload = value['payload'];
    if (!isPositiveInteger(requestId) || !isNonEmptyString(payload)) {
      return null;
    }
    return { type: 'projects-state-response', requestId, payload };
  }
  if (type === 'project-notes-response') {
    const requestId = value['requestId'];
    const payload = value['payload'];
    if (!isPositiveInteger(requestId) || !isNonEmptyString(payload)) {
      return null;
    }
    return { type: 'project-notes-response', requestId, payload };
  }
  if (type === 'project-tldr-response') {
    const requestId = value['requestId'];
    const payload = value['payload'];
    if (!isPositiveInteger(requestId) || !isNonEmptyString(payload)) {
      return null;
    }
    return { type: 'project-tldr-response', requestId, payload };
  }
  if (type === 'set-project-tldr-response') {
    const requestId = value['requestId'];
    const payload = value['payload'];
    if (!isPositiveInteger(requestId) || !isNonEmptyString(payload)) {
      return null;
    }
    return { type: 'set-project-tldr-response', requestId, payload };
  }
  if (type === 'sandbox-snapshot') {
    const snapshot = parseWorkerSandboxSnapshot(value['snapshot']);
    return snapshot === null ? null : { type: 'sandbox-snapshot', snapshot };
  }
  if (type === 'questionnaire-resolve') {
    const id = value['id'];
    const outcome = value['outcome'];
    if (!isNonEmptyString(id)) {
      return null;
    }
    if (outcome === 'Answered') {
      const rawAnswers = value['answers'];
      if (!Array.isArray(rawAnswers) || rawAnswers.length > QUESTIONNAIRE_MAX_QUESTIONS) {
        return null;
      }
      const answers: string[] = [];
      for (const entry of rawAnswers) {
        if (typeof entry !== 'string') {
          return null;
        }
        answers.push(entry);
      }
      const remarks = value['remarks'];
      if (remarks !== undefined && typeof remarks !== 'string') {
        return null;
      }
      return {
        type: 'questionnaire-resolve',
        id,
        outcome: 'Answered',
        answers,
        ...(remarks !== undefined ? { remarks } : {}),
      };
    }
    if (outcome === 'Dismissed') {
      if (value['answers'] !== undefined || value['remarks'] !== undefined) {
        return null;
      }
      return { type: 'questionnaire-resolve', id, outcome: 'Dismissed' };
    }
    return null;
  }
  if (type === 'retro-resolve') {
    const id = value['id'];
    const outcome = value['outcome'];
    if (!isNonEmptyString(id)) {
      return null;
    }
    if (outcome === 'Dismissed') {
      if (
        value['fixes'] !== undefined ||
        value['remarks'] !== undefined ||
        value['additions'] !== undefined
      ) {
        return null;
      }
      return { type: 'retro-resolve', id, outcome: 'Dismissed' };
    }
    if (outcome !== 'Redone' && outcome !== 'Submitted') {
      return null;
    }
    const rawFixes = value['fixes'];
    const rawRemarks = value['remarks'];
    if (
      !Array.isArray(rawFixes) ||
      rawFixes.length > RETRO_MAX_ITEMS ||
      typeof rawRemarks !== 'string' ||
      rawRemarks.length > RETRO_REMARKS_MAX_LENGTH
    ) {
      return null;
    }
    const fixes: string[] = [];
    for (const entry of rawFixes) {
      if (typeof entry !== 'string' || entry.length > RETRO_FIX_MAX_LENGTH) {
        return null;
      }
      fixes.push(entry);
    }
    if (outcome === 'Submitted') {
      if (value['additions'] !== undefined) {
        return null;
      }
      return { type: 'retro-resolve', id, outcome: 'Submitted', fixes, remarks: rawRemarks };
    }
    const rawAdditions = value['additions'];
    if (!Array.isArray(rawAdditions)) {
      return null;
    }
    const additions: RetroAddition[] = [];
    for (const entry of rawAdditions) {
      const addition = parseRetroAddition(entry);
      if (addition === null) {
        return null;
      }
      additions.push(addition);
    }
    return { type: 'retro-resolve', id, outcome: 'Redone', fixes, remarks: rawRemarks, additions };
  }
  if (type === 'stop') {
    return { type: 'stop' };
  }
  return null;
}

function parseStringList(value: unknown): string[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const result: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') {
      return null;
    }
    result.push(entry);
  }
  return result;
}

function parseQueueState(value: unknown): SessionQueueState | null {
  if (!isRecord(value)) {
    return null;
  }
  const steering = parseStringList(value['steering']);
  const followUp = parseStringList(value['followUp']);
  if (steering === null || followUp === null) {
    return null;
  }
  return { steering, followUp };
}

export function parseWorkerToMainMessage(value: unknown): WorkerToMainMessage | null {
  if (!isRecord(value)) {
    return null;
  }
  const type = value['type'];
  if (type === 'output') {
    const data = value['data'];
    return typeof data === 'string' ? { type: 'output', data } : null;
  }
  if (type === 'ready') {
    const sessionId = value['sessionId'];
    const sessionFile = value['sessionFile'];
    const agentTempDir = value['agentTempDir'];
    if (sessionId !== undefined && !isNonEmptyString(sessionId)) {
      return null;
    }
    if (sessionFile !== undefined && !isNonEmptyString(sessionFile)) {
      return null;
    }
    if (agentTempDir !== undefined && !isNonEmptyString(agentTempDir)) {
      return null;
    }
    return {
      type: 'ready',
      ...(sessionId !== undefined ? { sessionId } : {}),
      ...(sessionFile !== undefined ? { sessionFile } : {}),
      ...(agentTempDir !== undefined ? { agentTempDir } : {}),
    };
  }
  if (type === 'agent-temp') {
    const agentTempDir = value['agentTempDir'];
    return isNonEmptyString(agentTempDir) ? { type: 'agent-temp', agentTempDir } : null;
  }
  if (type === 'commands') {
    const commands = parseDraftCommands(value['commands']);
    return commands === null ? null : { type: 'commands', commands };
  }
  if (type === 'transcript-appended') {
    const sessionFile = value['sessionFile'];
    if (sessionFile !== undefined && !isNonEmptyString(sessionFile)) {
      return null;
    }
    return {
      type: 'transcript-appended',
      ...(sessionFile !== undefined ? { sessionFile } : {}),
    };
  }
  if (type === 'state') {
    const generating = value['generating'];
    const queue = parseQueueState(value['queue']);
    if (typeof generating !== 'boolean' || queue === null) {
      return null;
    }
    return { type: 'state', generating, queue };
  }
  if (type === 'artifact') {
    const artifact = parseArtifact(value['artifact']);
    return artifact === null ? null : { type: 'artifact', artifact };
  }
  if (type === 'questionnaire-pending') {
    const pending = parsePendingQuestionnaire(value['pending']);
    return pending === null ? null : { type: 'questionnaire-pending', pending };
  }
  if (type === 'questionnaire-stale') {
    const id = value['id'];
    return isNonEmptyString(id) ? { type: 'questionnaire-stale', id } : null;
  }
  if (type === 'conversation-message') {
    // Worker records are agent-authored only; main records human messages.
    const record = parseConversationRecord(value['record']);
    if (record === null || record.kind === 'humanMessage') {
      return null;
    }
    return { type: 'conversation-message', record };
  }
  if (type === 'conversation-stats') {
    const meter = parseConversationMeter(value['meter']);
    return meter === null ? null : { type: 'conversation-stats', meter };
  }
  if (type === 'retro-pending') {
    const pending = parsePendingRetro(value['pending']);
    return pending === null ? null : { type: 'retro-pending', pending };
  }
  if (type === 'retro-stale') {
    const id = value['id'];
    return isNonEmptyString(id) ? { type: 'retro-stale', id } : null;
  }
  if (type === 'error') {
    const message = value['message'];
    return isNonEmptyString(message) ? { type: 'error', message } : null;
  }
  if (type === 'rename-result') {
    const requestId = value['requestId'];
    const ok = value['ok'];
    const error = value['error'];
    if (!isPositiveInteger(requestId) || typeof ok !== 'boolean') {
      return null;
    }
    if (ok) {
      return error === undefined ? { type: 'rename-result', requestId, ok: true } : null;
    }
    return isNonEmptyString(error) ? { type: 'rename-result', requestId, ok: false, error } : null;
  }
  if (type === 'projects-state-request') {
    const requestId = value['requestId'];
    const projectId = value['projectId'];
    if (!isPositiveInteger(requestId)) {
      return null;
    }
    if (projectId !== undefined && !isNonEmptyString(projectId)) {
      return null;
    }
    return {
      type: 'projects-state-request',
      requestId,
      ...(projectId !== undefined ? { projectId } : {}),
    };
  }
  if (type === 'project-notes-request') {
    const requestId = value['requestId'];
    return isPositiveInteger(requestId) ? { type: 'project-notes-request', requestId } : null;
  }
  if (type === 'project-tldr-request') {
    const requestId = value['requestId'];
    return isPositiveInteger(requestId) ? { type: 'project-tldr-request', requestId } : null;
  }
  if (type === 'set-project-tldr-request') {
    const requestId = value['requestId'];
    const paragraph = value['paragraph'];
    if (!isPositiveInteger(requestId) || !isNonEmptyString(paragraph)) {
      return null;
    }
    return { type: 'set-project-tldr-request', requestId, paragraph };
  }
  if (type === 'exited') {
    const code = value['code'];
    return typeof code === 'number' && Number.isInteger(code) ? { type: 'exited', code } : null;
  }
  return null;
}
