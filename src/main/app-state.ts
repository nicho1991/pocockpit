import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { parseAttachmentsState } from '../shared/attachment-store';
import type { AttachmentsState } from '../shared/attachment-store';
import { parseConversationsState } from '../shared/conversation';
import type { ConversationsState } from '../shared/conversation';
import { normalizeOptionalWorkingDirectory } from '../shared/draft';
import {
  normalizeProjectName,
  parseInitialRepoPaths,
  parseOptionalProjectField,
} from '../shared/project';
import type { ProjectRecord } from '../shared/project';
import { parseProjectTldrRecord } from '../shared/project-tldr';
import { parseQuestionnairesState } from '../shared/questionnaire';
import type { QuestionnairesState } from '../shared/questionnaire';
import { parseRetrosState } from '../shared/retro';
import type { RetrosState } from '../shared/retro';
import { parseSkillPreferencesState } from '../shared/skill-preferences';
import type { SkillPreferencesState } from '../shared/skill-preferences';
import { parseSkillInvocationsState } from '../shared/skill-invocations';
import type { SkillInvocationsState } from '../shared/skill-invocations';
import { parseWindowGeometry } from './window-geometry';
import type { WindowGeometry } from './window-geometry';

export const APP_STATE_FILENAME = 'state.json';
export const CATALOG_VERSION = 4;

let tempFileCounter = 0;

export interface RememberedSession {
  readonly id: string;
  readonly path: string;
  readonly archived: boolean;
  readonly projectId?: string;
}

export interface CatalogState {
  readonly version: typeof CATALOG_VERSION;
  readonly projects: readonly ProjectRecord[];
  readonly sessions: readonly RememberedSession[];
  readonly selectedProjectId?: string | null;
  readonly lastWorkingDirectory?: string;
  readonly focusedSessionId?: string;
}

export interface AppState {
  readonly window?: WindowGeometry;
  readonly catalog?: CatalogState;
  readonly attachments?: AttachmentsState;
  readonly questionnaires?: QuestionnairesState;
  readonly conversations?: ConversationsState;
  readonly retros?: RetrosState;
  readonly skills?: SkillPreferencesState;
  readonly skillInvocations?: SkillInvocationsState;
}

export type StateErrorLogger = (message: string, error: unknown) => void;

export interface AppStateStore {
  readState(): AppState | null;
  getWindowGeometry(): WindowGeometry | null;
  getCatalog(): CatalogState | null;
  getAttachments(): AttachmentsState | null;
  getQuestionnaires(): QuestionnairesState | null;
  getConversations(): ConversationsState | null;
  getRetros(): RetrosState | null;
  getSkillPreferences(): SkillPreferencesState | null;
  getSkillInvocations(): SkillInvocationsState | null;
  saveWindowGeometry(geometry: WindowGeometry): boolean;
  saveCatalog(catalog: CatalogState): boolean;
  saveAttachments(attachments: AttachmentsState): boolean;
  saveQuestionnaires(questionnaires: QuestionnairesState): boolean;
  saveConversations(conversations: ConversationsState): boolean;
  saveRetros(retros: RetrosState): boolean;
  saveSkillPreferences(skills: SkillPreferencesState): boolean;
  saveSkillInvocations(skillInvocations: SkillInvocationsState): boolean;
}

function logStateError(message: string, error: unknown): void {
  console.error(`Pocockpit app state: ${message}`, error);
}

function isNotFoundError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseProjectRecord(value: unknown, requireNotes: boolean): ProjectRecord | null {
  if (!isPlainRecord(value)) {
    return null;
  }
  const id = value['id'];
  const rawName = value['name'];
  const rawArchived = value['archived'];
  const rawNotes = value['notes'];
  if (!isNonEmptyString(id) || typeof rawName !== 'string') {
    return null;
  }
  if (rawArchived !== undefined && typeof rawArchived !== 'boolean') {
    return null;
  }
  const name = normalizeProjectName(rawName);
  if (name === null) {
    return null;
  }
  if (requireNotes && typeof rawNotes !== 'string') {
    return null;
  }
  const directory = parseOptionalProjectField(value['directory']);
  const branch = parseOptionalProjectField(value['branch']);
  const initialRepoPaths = parseInitialRepoPaths(value['initialRepoPaths']);
  // An unrecognized stored TLDR is treated as never written so the Project and its Sessions survive.
  const tldr = parseProjectTldrRecord(value['tldr']) ?? null;
  if (directory === undefined || branch === undefined || initialRepoPaths === undefined) {
    return null;
  }
  const notes = typeof rawNotes === 'string' ? rawNotes : '';
  return {
    id,
    name,
    notes,
    archived: rawArchived === true,
    directory,
    branch,
    initialRepoPaths,
    ...(tldr === null ? {} : { tldr }),
  };
}

function parseProjects(value: unknown, requireNotes: boolean): ProjectRecord[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const projects: ProjectRecord[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    const project = parseProjectRecord(entry, requireNotes);
    if (project === null || seen.has(project.id)) {
      continue;
    }
    seen.add(project.id);
    projects.push(project);
  }
  return projects;
}

function parseRememberedSession(
  value: unknown,
  knownProjectIds: ReadonlySet<string>,
): RememberedSession | null {
  if (!isPlainRecord(value)) {
    return null;
  }
  const id = value['id'];
  const filePath = value['path'];
  const archived = value['archived'];
  if (!isNonEmptyString(id) || !isNonEmptyString(filePath) || typeof archived !== 'boolean') {
    return null;
  }
  const rawProjectId = value['projectId'];
  if (rawProjectId === undefined || rawProjectId === null) {
    return { id, path: filePath, archived };
  }
  if (!isNonEmptyString(rawProjectId)) {
    return null;
  }
  if (!knownProjectIds.has(rawProjectId)) {
    return { id, path: filePath, archived };
  }
  return { id, path: filePath, archived, projectId: rawProjectId };
}

function parseRememberedSessions(
  rawSessions: readonly unknown[],
  knownProjectIds: ReadonlySet<string>,
): RememberedSession[] {
  const sessions: RememberedSession[] = [];
  for (const entry of rawSessions) {
    const parsed = parseRememberedSession(entry, knownProjectIds);
    if (parsed !== null) {
      sessions.push(parsed);
    }
  }
  return sessions;
}

function parseCatalog(record: Record<string, unknown>, requireNotes: boolean): CatalogState | null {
  const rawSessions = record['sessions'];
  if (!Array.isArray(rawSessions)) {
    return null;
  }
  const projects = parseProjects(record['projects'], requireNotes);
  const knownProjectIds = new Set(projects.map((project) => project.id));
  const sessions = parseRememberedSessions(rawSessions, knownProjectIds);
  const catalog: {
    version: typeof CATALOG_VERSION;
    projects: readonly ProjectRecord[];
    sessions: readonly RememberedSession[];
    selectedProjectId?: string | null;
    lastWorkingDirectory?: string;
    focusedSessionId?: string;
  } = { version: CATALOG_VERSION, projects, sessions };
  if (Object.prototype.hasOwnProperty.call(record, 'selectedProjectId')) {
    const selected = record['selectedProjectId'];
    if (selected === null || isNonEmptyString(selected)) {
      catalog.selectedProjectId = selected;
    }
  }
  if (typeof record['lastWorkingDirectory'] === 'string') {
    const workingDirectory = normalizeOptionalWorkingDirectory(record['lastWorkingDirectory']);
    if (workingDirectory !== null) {
      catalog.lastWorkingDirectory = workingDirectory;
    }
  }
  if (isNonEmptyString(record['focusedSessionId'])) {
    catalog.focusedSessionId = record['focusedSessionId'];
  }
  return catalog;
}

function migrateV1Catalog(record: Record<string, unknown>): CatalogState | null {
  const rawSessions = record['sessions'];
  if (!Array.isArray(rawSessions)) {
    return null;
  }
  const sessions: RememberedSession[] = [];
  for (const entry of rawSessions) {
    if (!isPlainRecord(entry)) {
      continue;
    }
    const id = entry['id'];
    const filePath = entry['path'];
    const legacyProject = entry['project'];
    const archived = entry['archived'];
    if (
      !isNonEmptyString(id) ||
      !isNonEmptyString(filePath) ||
      !isNonEmptyString(legacyProject) ||
      typeof archived !== 'boolean'
    ) {
      continue;
    }
    sessions.push({ id, path: filePath, archived });
  }
  const catalog: {
    version: typeof CATALOG_VERSION;
    projects: readonly ProjectRecord[];
    sessions: readonly RememberedSession[];
    focusedSessionId?: string;
  } = { version: CATALOG_VERSION, projects: [], sessions };
  if (isNonEmptyString(record['focusedSessionId'])) {
    catalog.focusedSessionId = record['focusedSessionId'];
  }
  return catalog;
}

export function parseCatalogState(value: unknown): CatalogState | null {
  if (!isPlainRecord(value)) {
    return null;
  }
  const version = value['version'];
  if (version === CATALOG_VERSION || version === 3) {
    return parseCatalog(value, true);
  }
  if (version === 2) {
    return parseCatalog(value, false);
  }
  if (version === undefined) {
    return migrateV1Catalog(value);
  }
  return null;
}

export function parseAppState(value: unknown): AppState | null {
  if (!isPlainRecord(value)) {
    return null;
  }

  const state: {
    window?: WindowGeometry;
    catalog?: CatalogState;
    attachments?: AttachmentsState;
    questionnaires?: QuestionnairesState;
    conversations?: ConversationsState;
    retros?: RetrosState;
    skills?: SkillPreferencesState;
    skillInvocations?: SkillInvocationsState;
  } = {};

  const geometry = parseWindowGeometry(value['window']);
  if (geometry !== null) {
    state.window = geometry;
  }

  const parsedCatalog = parseCatalogState(value['catalog']);
  if (parsedCatalog !== null) {
    state.catalog = parsedCatalog;
  }

  const parsedAttachments = parseAttachmentsState(value['attachments']);
  if (parsedAttachments !== null) {
    state.attachments = parsedAttachments;
  }

  const parsedQuestionnaires = parseQuestionnairesState(value['questionnaires']);
  if (parsedQuestionnaires !== null) {
    state.questionnaires = parsedQuestionnaires;
  }

  const parsedConversations = parseConversationsState(value['conversations']);
  if (parsedConversations !== null) {
    state.conversations = parsedConversations;
  }
  const parsedRetros = parseRetrosState(value['retros']);
  if (parsedRetros !== null) {
    state.retros = parsedRetros;
  }

  const parsedSkills = parseSkillPreferencesState(value['skills']);
  if (parsedSkills !== null) {
    state.skills = parsedSkills;
  }
  const parsedSkillInvocations = parseSkillInvocationsState(value['skillInvocations']);
  if (parsedSkillInvocations !== null) {
    state.skillInvocations = parsedSkillInvocations;
  }

  return state;
}

export function readAppState(
  statePath: string,
  logError: StateErrorLogger = logStateError,
): AppState | null {
  let raw: string;
  try {
    raw = readFileSync(statePath, 'utf8');
  } catch (error) {
    if (!isNotFoundError(error)) {
      logError(`failed to read ${statePath}`, error);
    }
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch (error) {
    logError(`failed to parse ${statePath}`, error);
    return null;
  }

  const state = parseAppState(parsed);
  if (state === null) {
    logError(`unexpected state shape in ${statePath}`, parsed);
  }
  return state;
}

export function writeAppState(
  statePath: string,
  state: AppState,
  logError: StateErrorLogger = logStateError,
): boolean {
  try {
    mkdirSync(dirname(statePath), { recursive: true });
    tempFileCounter += 1;
    const tempPath = join(
      dirname(statePath),
      `.${String(process.pid)}-${String(tempFileCounter)}.tmp`,
    );
    try {
      writeFileSync(tempPath, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
      renameSync(tempPath, statePath);
    } catch (error) {
      rmSync(tempPath, { force: true });
      throw error;
    }
    return true;
  } catch (error) {
    logError(`failed to write ${statePath}`, error);
    return false;
  }
}

export function mergeAppState(
  current: AppState | null,
  patch: {
    readonly window?: WindowGeometry;
    readonly catalog?: CatalogState;
    readonly attachments?: AttachmentsState;
    readonly questionnaires?: QuestionnairesState;
    readonly conversations?: ConversationsState;
    readonly retros?: RetrosState;
    readonly skills?: SkillPreferencesState;
    readonly skillInvocations?: SkillInvocationsState;
  },
): AppState {
  const window = patch.window ?? current?.window;
  const catalog = patch.catalog ?? current?.catalog;
  const attachments = patch.attachments ?? current?.attachments;
  const questionnaires = patch.questionnaires ?? current?.questionnaires;
  const conversations = patch.conversations ?? current?.conversations;
  const retros = patch.retros ?? current?.retros;
  const skills = patch.skills ?? current?.skills;
  const skillInvocations = patch.skillInvocations ?? current?.skillInvocations;
  const next: {
    window?: WindowGeometry;
    catalog?: CatalogState;
    attachments?: AttachmentsState;
    questionnaires?: QuestionnairesState;
    conversations?: ConversationsState;
    retros?: RetrosState;
    skills?: SkillPreferencesState;
    skillInvocations?: SkillInvocationsState;
  } = {};
  if (window !== undefined) {
    next.window = window;
  }
  if (catalog !== undefined) {
    next.catalog = catalog;
  }
  if (attachments !== undefined) {
    next.attachments = attachments;
  }
  if (questionnaires !== undefined) {
    next.questionnaires = questionnaires;
  }
  if (conversations !== undefined) {
    next.conversations = conversations;
  }
  if (retros !== undefined) {
    next.retros = retros;
  }
  if (skills !== undefined) {
    next.skills = skills;
  }
  if (skillInvocations !== undefined) {
    next.skillInvocations = skillInvocations;
  }
  return next;
}

export function createStateStore(
  statePath: string,
  logError: StateErrorLogger = logStateError,
): AppStateStore {
  const readState = (): AppState | null => readAppState(statePath, logError);

  return {
    readState,
    getWindowGeometry() {
      return readState()?.window ?? null;
    },
    getCatalog() {
      return readState()?.catalog ?? null;
    },
    getAttachments() {
      return readState()?.attachments ?? null;
    },
    getQuestionnaires() {
      return readState()?.questionnaires ?? null;
    },
    getConversations() {
      return readState()?.conversations ?? null;
    },
    getRetros() {
      return readState()?.retros ?? null;
    },
    getSkillPreferences() {
      return readState()?.skills ?? null;
    },
    getSkillInvocations() {
      return readState()?.skillInvocations ?? null;
    },
    saveWindowGeometry(geometry) {
      return writeAppState(statePath, mergeAppState(readState(), { window: geometry }), logError);
    },
    saveCatalog(catalog) {
      return writeAppState(statePath, mergeAppState(readState(), { catalog }), logError);
    },
    saveAttachments(attachments) {
      return writeAppState(statePath, mergeAppState(readState(), { attachments }), logError);
    },
    saveQuestionnaires(questionnaires) {
      return writeAppState(statePath, mergeAppState(readState(), { questionnaires }), logError);
    },
    saveConversations(conversations) {
      return writeAppState(statePath, mergeAppState(readState(), { conversations }), logError);
    },
    saveRetros(retros) {
      return writeAppState(statePath, mergeAppState(readState(), { retros }), logError);
    },
    saveSkillPreferences(skills) {
      return writeAppState(statePath, mergeAppState(readState(), { skills }), logError);
    },
    saveSkillInvocations(skillInvocations) {
      return writeAppState(statePath, mergeAppState(readState(), { skillInvocations }), logError);
    },
  };
}
