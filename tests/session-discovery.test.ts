import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SessionManager as PiSessionManager } from '@earendil-works/pi-coding-agent';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { prepareSandboxAgentDir } from '../src/main/sandbox-agent-dir';
import { discoverPiSessions } from '../src/main/session-discovery';

const SESSION_ID = '11111111-2222-4333-8444-555555555555';

describe('app-created Session rediscovery', () => {
  let root: string;
  let sourceAgentDir: string;
  let projectDir: string;
  let previousAgentDir: string | undefined;

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'pocockpit-discovery-'));
    sourceAgentDir = path.join(root, 'agent');
    projectDir = path.join(root, 'project');
    mkdirSync(path.join(sourceAgentDir, 'sessions'), { recursive: true });
    mkdirSync(projectDir, { recursive: true });
    previousAgentDir = process.env['PI_CODING_AGENT_DIR'];
    process.env['PI_CODING_AGENT_DIR'] = sourceAgentDir;
  });

  afterEach(() => {
    if (previousAgentDir === undefined) {
      Reflect.deleteProperty(process.env, 'PI_CODING_AGENT_DIR');
    } else {
      process.env['PI_CODING_AGENT_DIR'] = previousAgentDir;
    }
    rmSync(root, { recursive: true, force: true });
  });

  it('lands new Sessions in the default per-cwd folder through the worker overlay and rediscovers them', async () => {
    expect(await discoverPiSessions()).toEqual([]);
    const overlay = prepareSandboxAgentDir({ sourceAgentDir, cwd: projectDir });
    try {
      const manager = PiSessionManager.create(projectDir, undefined, { id: SESSION_ID });
      manager.appendSessionInfo('Draft sandbox proof hello');
      manager.appendMessage({
        role: 'user',
        content: [{ type: 'text', text: 'Draft sandbox proof hello' }],
        timestamp: Date.now(),
      });
    } finally {
      overlay.dispose();
    }

    const discovered = await discoverPiSessions();
    expect(
      discovered.map((session) => [session.id, session.workingDirectory, session.name]),
    ).toEqual([[SESSION_ID, projectDir, 'Draft sandbox proof hello']]);
    const sessionsDir = path.join(sourceAgentDir, 'sessions');
    expect(readdirSync(sessionsDir).filter((entry) => entry.endsWith('.jsonl'))).toEqual([]);
    const found = discovered[0];
    expect(found?.path.startsWith(`${sessionsDir}${path.sep}`)).toBe(true);
    expect(existsSync(found?.path ?? '')).toBe(true);
  });
});
