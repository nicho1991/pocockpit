import { readFile } from 'node:fs/promises';

import type { LegacyTurn } from '../shared/conversation';
import { isRecord } from '../shared/record';

function extractText(content: unknown): string {
  if (typeof content === 'string') {
    return content.trim();
  }
  if (!Array.isArray(content)) {
    return '';
  }
  const parts: string[] = [];
  for (const part of content) {
    if (!isRecord(part) || part['type'] !== 'text') {
      continue;
    }
    const value = part['text'];
    if (typeof value === 'string' && value.length > 0) {
      parts.push(value);
    }
  }
  return parts.join('').trim();
}

function parseEntries(source: string): Record<string, unknown>[] {
  const entries: Record<string, unknown>[] = [];
  for (const line of source.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (isRecord(parsed)) {
      entries.push(parsed);
    }
  }
  return entries;
}

function isFinalAssistantMessage(message: Record<string, unknown>): boolean {
  return message['role'] === 'assistant' && message['stopReason'] === 'stop';
}

function entryBeforeCutoff(entry: Record<string, unknown>, cutoffIso: string | undefined): boolean {
  if (cutoffIso === undefined) {
    return true;
  }
  const raw = entry['timestamp'];
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    // Older entries without timestamps are tolerated as legacy content.
    return true;
  }
  const entryTime = Date.parse(raw);
  const cutoffTime = Date.parse(cutoffIso);
  if (Number.isFinite(entryTime) && Number.isFinite(cutoffTime)) {
    return entryTime < cutoffTime;
  }
  return raw < cutoffIso;
}

function projectEntries(jsonlContent: string, cutoffIso: string | undefined): LegacyTurn[] {
  const turns: LegacyTurn[] = [];
  let pendingAssistant: string | null = null;
  const flushAssistant = (): void => {
    if (pendingAssistant !== null) {
      turns.push({ role: 'assistant', text: pendingAssistant });
      pendingAssistant = null;
    }
  };

  for (const entry of parseEntries(jsonlContent)) {
    if (!entryBeforeCutoff(entry, cutoffIso)) {
      continue;
    }
    if (entry['type'] !== 'message') {
      continue;
    }
    const message = entry['message'];
    if (!isRecord(message)) {
      continue;
    }
    if (message['role'] === 'user') {
      flushAssistant();
      const prompt = extractText(message['content']);
      if (prompt.length > 0) {
        turns.push({ role: 'user', text: prompt });
      }
      continue;
    }
    if (isFinalAssistantMessage(message)) {
      const answer = extractText(message['content']);
      pendingAssistant = answer.length > 0 ? answer : null;
    }
  }
  flushAssistant();
  return turns;
}

// Tolerant read-only projection: user prompts and the last stop-reason assistant text before the next prompt.
export function projectLegacyTranscript(jsonlContent: string): LegacyTurn[] {
  return projectEntries(jsonlContent, undefined);
}

// Deterministic cutoff projection: only transcript entries strictly before the first Conversation record.
export function projectLegacyTranscriptBefore(
  jsonlContent: string,
  cutoffIso: string,
): LegacyTurn[] {
  return projectEntries(jsonlContent, cutoffIso);
}

export async function readLegacyTranscript(
  filePath: string,
  cutoffIso?: string,
): Promise<LegacyTurn[]> {
  try {
    const content = await readFile(filePath, 'utf8');
    return cutoffIso === undefined
      ? projectLegacyTranscript(content)
      : projectLegacyTranscriptBefore(content, cutoffIso);
  } catch {
    return [];
  }
}
