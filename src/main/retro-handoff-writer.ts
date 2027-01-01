import { randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import {
  normalizeRetroHandoffSlug,
  renderRetroHandoff,
  retroHandoffSlug,
} from '../shared/retro-handoff';
import type { RetroHandoffSlugSource } from '../shared/retro-handoff';
import type { RetroRecord } from '../shared/retro';
import { errorMessage } from './error-message';

export const RETRO_HANDOFFS_DIR_NAME = 'handoffs';
export const RETRO_HANDOFF_MAX_ATTEMPTS = 1000;

export interface RetroHandoffFileSystem {
  ensureDir(directory: string): void;
  exists(path: string): boolean;
  writeNew(path: string, content: string): void;
  remove?(path: string): void;
}

export interface RetroHandoffWriterOptions {
  readonly handoffsDir?: string;
  readonly now?: () => string;
  readonly slugFor?: (source: RetroHandoffSlugSource) => string;
  readonly fileSystem?: RetroHandoffFileSystem;
}

export interface RetroHandoffWriteRequest {
  readonly record: RetroRecord;
  readonly slug: RetroHandoffSlugSource;
  readonly spansMultipleSessions?: boolean;
}

export type RetroHandoffWriteResult =
  | { readonly ok: true; readonly path: string; readonly document: string }
  | { readonly ok: false; readonly error: string };

export interface RetroHandoffWriter {
  write(request: RetroHandoffWriteRequest): RetroHandoffWriteResult;
  remove(path: string): void;
}

export function resolvePiAgentDir(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string {
  const configured = env['PI_CODING_AGENT_DIR']?.trim() ?? '';
  return configured.length > 0 ? configured : join(home, '.pi', 'agent');
}

export function resolveRetroHandoffsDir(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string {
  return join(resolvePiAgentDir(env, home), RETRO_HANDOFFS_DIR_NAME);
}

function tempPathFor(path: string, stamp: string): string {
  const sanitized = stamp.replace(/[^0-9A-Za-z]/gu, '');
  return `${path}.${sanitized}-${randomUUID().slice(0, 8)}.tmp`;
}

function defaultFileSystem(now: () => string): RetroHandoffFileSystem {
  return {
    ensureDir(directory) {
      mkdirSync(directory, { recursive: true });
    },
    exists(path) {
      return existsSync(path);
    },
    writeNew(path, content) {
      const temp = tempPathFor(path, now());
      try {
        writeFileSync(temp, content, { encoding: 'utf8', flag: 'wx' });
        linkSync(temp, path);
      } finally {
        rmSync(temp, { force: true });
      }
    },
    remove(path) {
      rmSync(path, { force: true });
    },
  };
}

function candidateName(base: string, attempt: number): string {
  return attempt <= 1 ? `${base}.md` : `${base}-${String(attempt)}.md`;
}

export function createRetroHandoffWriter(options: RetroHandoffWriterOptions): RetroHandoffWriter {
  const now = options.now ?? (() => new Date().toISOString());
  const slugFor = options.slugFor ?? retroHandoffSlug;
  const fileSystem = options.fileSystem ?? defaultFileSystem(now);
  const handoffsDir = options.handoffsDir ?? resolveRetroHandoffsDir();

  return {
    write(request) {
      try {
        fileSystem.ensureDir(handoffsDir);
      } catch (error: unknown) {
        return { ok: false, error: errorMessage(error) };
      }
      const base = normalizeRetroHandoffSlug(slugFor(request.slug));
      for (let attempt = 1; attempt <= RETRO_HANDOFF_MAX_ATTEMPTS; attempt += 1) {
        const path = join(handoffsDir, candidateName(base, attempt));
        if (fileSystem.exists(path)) {
          continue;
        }
        const document = renderRetroHandoff(request.record, {
          path,
          ...(request.spansMultipleSessions !== undefined
            ? { spansMultipleSessions: request.spansMultipleSessions }
            : {}),
        });
        try {
          fileSystem.writeNew(path, document);
        } catch (error: unknown) {
          if (fileSystem.exists(path)) {
            continue;
          }
          return { ok: false, error: errorMessage(error) };
        }
        return { ok: true, path, document };
      }
      return { ok: false, error: 'Could not find a free Retro Handoff filename.' };
    },
    remove(path) {
      if (fileSystem.remove !== undefined) {
        fileSystem.remove(path);
        return;
      }
      rmSync(path, { force: true });
    },
  };
}
