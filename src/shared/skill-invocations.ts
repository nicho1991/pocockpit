import { isRecord } from './record';
import type { SkillInvocationCounts } from './skills';

export const SKILL_INVOCATIONS_STATE_VERSION = 1;
export const INVOCATION_RECENT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
export const INVOCATION_FUTURE_SKEW_MS = 5 * 60 * 1000;

export type InvocationKind = 'explicit' | 'agentLoaded';

export interface InvocationEventRecord {
  readonly skill: string;
  readonly kind: InvocationKind;
  readonly timestampMs: number;
  readonly turn: number;
}

export interface SessionInvocationCacheRecord {
  readonly path: string;
  readonly processedBytes: number;
  readonly nextTurn: number;
  readonly events: readonly InvocationEventRecord[];
}

export interface SkillInvocationsState {
  readonly version: typeof SKILL_INVOCATIONS_STATE_VERSION;
  readonly sessions: Readonly<Record<string, SessionInvocationCacheRecord>>;
}

export interface ExtractedInvocationEvents {
  readonly events: readonly InvocationEventRecord[];
  readonly nextTurn: number;
  readonly consumedBytes: number;
}

export interface ExtractInvocationEventsOptions {
  readonly startTurn: number;
  readonly knownSkillPaths: ReadonlyMap<string, string>;
  readonly nowMs: number;
}

export interface ApplyTranscriptChunkOptions {
  readonly sessionPath: string;
  readonly knownSkillPaths: ReadonlyMap<string, string>;
  readonly nowMs: number;
}

export const EMPTY_SKILL_INVOCATION_COUNTS: SkillInvocationCounts = {
  last30: { explicit: 0, agentLoaded: 0 },
  allTime: { explicit: 0, agentLoaded: 0 },
};

const SKILL_FILE_NAME = 'SKILL.md';
const TIMESTAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?Z$/u;
// Matches pi's parseSkillBlock: only an anchored block in the first user text is an explicit run.
const SKILL_BLOCK_PATTERN =
  /^<skill name="([^"]+)" location="[^"]+">\n[\s\S]*?\n<\/skill>(?:\n\n[\s\S]+)?$/u;

export function parseInvocationTimestampMs(value: unknown, nowMs: number): number | null {
  if (typeof value !== 'string') {
    return null;
  }
  const match = TIMESTAMP_PATTERN.exec(value);
  if (match === null) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (
    calendar.getUTCFullYear() !== year ||
    calendar.getUTCMonth() !== month - 1 ||
    calendar.getUTCDate() !== day
  ) {
    return null;
  }
  const timestampMs = Date.parse(value);
  if (!Number.isFinite(timestampMs) || timestampMs > nowMs + INVOCATION_FUTURE_SKEW_MS) {
    return null;
  }
  return timestampMs;
}

export function normalizeSkillPath(input: string): string {
  const replaced = input.replace(/\\/gu, '/');
  const rooted = replaced.startsWith('/');
  const segments: string[] = [];
  for (const segment of replaced.split('/')) {
    if (segment.length === 0 || segment === '.') {
      continue;
    }
    if (segment === '..') {
      const last = segments.at(-1);
      if (last !== undefined && last !== '..') {
        segments.pop();
      } else if (!rooted) {
        segments.push(segment);
      }
      continue;
    }
    segments.push(segment);
  }
  return `${rooted ? '/' : ''}${segments.join('/')}`;
}

export function skillNameFromPath(
  readPath: string,
  knownSkillPaths: ReadonlyMap<string, string>,
): string | null {
  if (readPath.trim().length === 0 || readPath.endsWith('/') || readPath.endsWith('\\')) {
    return null;
  }
  const normalized = normalizeSkillPath(readPath);
  const known = knownSkillPaths.get(normalized) ?? knownSkillPaths.get(readPath);
  if (known !== undefined) {
    const name = known.trim();
    if (name.length > 0) {
      return name;
    }
  }
  const segments = normalized.split('/');
  if (segments.at(-1) !== SKILL_FILE_NAME) {
    return null;
  }
  const parent = segments.at(-2);
  if (parent === undefined || parent.length === 0 || parent === '..') {
    return null;
  }
  return parent;
}

function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      index += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function textParts(content: unknown): readonly string[] {
  if (typeof content === 'string') {
    return [content];
  }
  if (!Array.isArray(content)) {
    return [];
  }
  const parts: string[] = [];
  for (const part of content) {
    if (isRecord(part) && part['type'] === 'text' && typeof part['text'] === 'string') {
      parts.push(part['text']);
    }
  }
  return parts;
}

function collectExplicitEvents(
  content: unknown,
  timestampMs: number,
  turn: number,
  events: InvocationEventRecord[],
): void {
  for (const text of textParts(content)) {
    const match = SKILL_BLOCK_PATTERN.exec(text);
    if (match === null) {
      continue;
    }
    const name = (match[1] ?? '').trim();
    if (name.length === 0) {
      continue;
    }
    events.push({ skill: name, kind: 'explicit', timestampMs, turn });
  }
}

function collectAgentReadEvents(
  content: unknown,
  timestampMs: number,
  turn: number,
  knownSkillPaths: ReadonlyMap<string, string>,
  events: InvocationEventRecord[],
): void {
  if (!Array.isArray(content)) {
    return;
  }
  for (const part of content) {
    if (!isRecord(part) || part['type'] !== 'toolCall' || part['name'] !== 'read') {
      continue;
    }
    const args = part['arguments'];
    if (!isRecord(args) || typeof args['path'] !== 'string') {
      continue;
    }
    const skill = skillNameFromPath(args['path'], knownSkillPaths);
    if (skill === null) {
      continue;
    }
    events.push({ skill, kind: 'agentLoaded', timestampMs, turn });
  }
}

// Only complete newline-terminated lines are consumed; a partial tail is re-read from processedBytes.
export function extractInvocationEventsFromJsonl(
  chunk: string,
  options: ExtractInvocationEventsOptions,
): ExtractedInvocationEvents {
  const lastNewline = chunk.lastIndexOf('\n');
  if (lastNewline < 0) {
    return { events: [], nextTurn: options.startTurn, consumedBytes: 0 };
  }
  const consumed = chunk.slice(0, lastNewline + 1);
  const events: InvocationEventRecord[] = [];
  let turn = options.startTurn;
  for (const rawLine of consumed.split('\n')) {
    const line = rawLine.trim();
    if (line.length === 0) {
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(parsed) || parsed['type'] !== 'message') {
      continue;
    }
    const message = parsed['message'];
    if (!isRecord(message)) {
      continue;
    }
    const role = message['role'];
    if (role === 'user') {
      turn += 1;
    }
    const timestampMs = parseInvocationTimestampMs(parsed['timestamp'], options.nowMs);
    if (timestampMs === null) {
      continue;
    }
    if (role === 'user') {
      collectExplicitEvents(message['content'], timestampMs, turn, events);
    } else if (role === 'assistant') {
      collectAgentReadEvents(
        message['content'],
        timestampMs,
        turn,
        options.knownSkillPaths,
        events,
      );
    }
  }
  return { events, nextTurn: turn, consumedBytes: utf8ByteLength(consumed) };
}

function turnSkillKey(turn: number, skill: string): string {
  return `${String(turn)}\u0000${skill}`;
}

export function dedupeInvocationEvents(
  events: readonly InvocationEventRecord[],
): readonly InvocationEventRecord[] {
  const result: InvocationEventRecord[] = [];
  const positions = new Map<string, number>();
  for (const event of events) {
    const key = turnSkillKey(event.turn, event.skill);
    const position = positions.get(key);
    if (position === undefined) {
      positions.set(key, result.length);
      result.push(event);
      continue;
    }
    const existing = result[position];
    if (existing !== undefined && existing.kind !== 'explicit' && event.kind === 'explicit') {
      result[position] = event;
    }
  }
  return result;
}

export function applyTranscriptChunk(
  current: SessionInvocationCacheRecord | null,
  chunk: string,
  options: ApplyTranscriptChunkOptions,
): SessionInvocationCacheRecord {
  const extracted = extractInvocationEventsFromJsonl(chunk, {
    startTurn: current?.nextTurn ?? 0,
    knownSkillPaths: options.knownSkillPaths,
    nowMs: options.nowMs,
  });
  return {
    path: options.sessionPath,
    processedBytes: (current?.processedBytes ?? 0) + extracted.consumedBytes,
    nextTurn: extracted.nextTurn,
    events: dedupeInvocationEvents([...(current?.events ?? []), ...extracted.events]),
  };
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function parseInvocationEvent(value: unknown): InvocationEventRecord | null {
  if (!isRecord(value)) {
    return null;
  }
  const rawSkill = value['skill'];
  const kind = value['kind'];
  const timestampMs = value['timestampMs'];
  const turn = value['turn'];
  if (typeof rawSkill !== 'string') {
    return null;
  }
  const skill = rawSkill.trim();
  if (skill.length === 0) {
    return null;
  }
  if (kind !== 'explicit' && kind !== 'agentLoaded') {
    return null;
  }
  if (!isNonNegativeInteger(timestampMs) || !isNonNegativeInteger(turn)) {
    return null;
  }
  return { skill, kind, timestampMs, turn };
}

function nextTurnFromEvents(events: readonly InvocationEventRecord[]): number {
  let nextTurn = 0;
  for (const event of events) {
    nextTurn = Math.max(nextTurn, event.turn + 1);
  }
  return nextTurn;
}

function parseSessionRecord(value: unknown): SessionInvocationCacheRecord | null {
  if (!isRecord(value)) {
    return null;
  }
  const sessionPath = value['path'];
  const processedBytes = value['processedBytes'];
  if (typeof sessionPath !== 'string' || sessionPath.trim().length === 0) {
    return null;
  }
  if (!isNonNegativeInteger(processedBytes)) {
    return null;
  }
  const rawEvents = value['events'];
  const events: InvocationEventRecord[] = [];
  if (Array.isArray(rawEvents)) {
    for (const raw of rawEvents) {
      const event = parseInvocationEvent(raw);
      if (event !== null) {
        events.push(event);
      }
    }
  }
  const deduped = dedupeInvocationEvents(events);
  const rawNextTurn = value['nextTurn'];
  return {
    path: sessionPath,
    processedBytes,
    nextTurn: isNonNegativeInteger(rawNextTurn) ? rawNextTurn : nextTurnFromEvents(deduped),
    events: deduped,
  };
}

export function parseSkillInvocationsState(value: unknown): SkillInvocationsState | null {
  if (!isRecord(value) || value['version'] !== SKILL_INVOCATIONS_STATE_VERSION) {
    return null;
  }
  const rawSessions = value['sessions'];
  if (!isRecord(rawSessions)) {
    return null;
  }
  const sessions: Record<string, SessionInvocationCacheRecord> = {};
  for (const [sessionId, raw] of Object.entries(rawSessions)) {
    if (sessionId.length === 0) {
      continue;
    }
    const record = parseSessionRecord(raw);
    if (record !== null) {
      sessions[sessionId] = record;
    }
  }
  return { version: SKILL_INVOCATIONS_STATE_VERSION, sessions };
}

export function aggregateInvocationCounts(
  sessions: Readonly<Record<string, SessionInvocationCacheRecord>>,
  nowMs: number,
): Readonly<Record<string, SkillInvocationCounts>> {
  const cutoffMs = nowMs - INVOCATION_RECENT_WINDOW_MS;
  const totals = new Map<
    string,
    {
      last30Explicit: number;
      last30AgentLoaded: number;
      allExplicit: number;
      allAgentLoaded: number;
    }
  >();
  for (const record of Object.values(sessions)) {
    for (const event of record.events) {
      const entry = totals.get(event.skill) ?? {
        last30Explicit: 0,
        last30AgentLoaded: 0,
        allExplicit: 0,
        allAgentLoaded: 0,
      };
      const recent = event.timestampMs >= cutoffMs;
      if (event.kind === 'explicit') {
        entry.allExplicit += 1;
        if (recent) {
          entry.last30Explicit += 1;
        }
      } else {
        entry.allAgentLoaded += 1;
        if (recent) {
          entry.last30AgentLoaded += 1;
        }
      }
      totals.set(event.skill, entry);
    }
  }
  const counts: Record<string, SkillInvocationCounts> = {};
  for (const [skill, entry] of totals) {
    counts[skill] = {
      last30: { explicit: entry.last30Explicit, agentLoaded: entry.last30AgentLoaded },
      allTime: { explicit: entry.allExplicit, agentLoaded: entry.allAgentLoaded },
    };
  }
  return counts;
}

export function invocationCountsFor(
  counts: Readonly<Record<string, SkillInvocationCounts>>,
  skillName: string,
): SkillInvocationCounts {
  return counts[skillName] ?? EMPTY_SKILL_INVOCATION_COUNTS;
}
