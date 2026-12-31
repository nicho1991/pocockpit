import type { ParentPort } from 'electron';
import { existsSync, mkdirSync } from 'node:fs';

import { errorMessage } from './error-message';
import { preparePiEnvironment } from './pi-runtime';

const WRITER_SYSTEM_PROMPT =
  'You write the Project TLDR for a Pocockpit Project. Return only one plain present-tense paragraph, with no heading, label, markdown, bullets, or commentary.';

interface WriterRunMessage {
  readonly type: 'run';
  readonly prompt: string;
  readonly cwd: string | null;
}

function parseRunMessage(value: unknown): WriterRunMessage | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (record['type'] !== 'run') {
    return null;
  }
  const prompt = record['prompt'];
  const cwd = record['cwd'];
  if (typeof prompt !== 'string' || prompt.trim().length === 0) {
    return null;
  }
  if (!(cwd === null || cwd === undefined || typeof cwd === 'string')) {
    return null;
  }
  return { type: 'run', prompt, cwd: typeof cwd === 'string' ? cwd : null };
}

async function runWriterPrompt(prompt: string, requestedCwd: string | null): Promise<string> {
  preparePiEnvironment();
  const pi = await import('@earendil-works/pi-coding-agent');
  const agentDir = pi.getAgentDir();
  mkdirSync(agentDir, { recursive: true });
  const cwd =
    requestedCwd !== null && existsSync(requestedCwd)
      ? requestedCwd
      : existsSync(process.cwd())
        ? process.cwd()
        : (process.env['HOME'] ?? '/');
  const settingsManager = pi.SettingsManager.create(cwd, agentDir);
  const resourceLoader = new pi.DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    systemPrompt: WRITER_SYSTEM_PROMPT,
  });
  await resourceLoader.reload();
  const { session } = await pi.createAgentSession({
    cwd,
    agentDir,
    settingsManager,
    resourceLoader,
    sessionManager: pi.SessionManager.inMemory(cwd),
    noTools: 'all',
  });
  try {
    await session.prompt(prompt, { expandPromptTemplates: false });
    const text = session.getLastAssistantText();
    if (typeof text !== 'string' || text.trim().length === 0) {
      throw new Error('Project TLDR writer returned no response.');
    }
    return text;
  } finally {
    session.dispose();
  }
}

function main(parentPort: ParentPort): void {
  const post = (message: unknown): void => {
    try {
      parentPort.postMessage(message);
    } catch {
      // The main process may already be gone.
    }
  };
  parentPort.on('message', (event: unknown) => {
    const payload =
      typeof event === 'object' && event !== null && 'data' in event
        ? (event as { readonly data: unknown }).data
        : event;
    const message = parseRunMessage(payload);
    if (message === null) {
      return;
    }
    void runWriterPrompt(message.prompt, message.cwd).then(
      (text) => {
        post({ type: 'result', text });
        setTimeout(() => process.exit(0), 0);
      },
      (error: unknown) => {
        post({ type: 'error', message: errorMessage(error) });
        setTimeout(() => process.exit(1), 0);
      },
    );
  });
}

const parentPort = (process as unknown as { readonly parentPort?: ParentPort }).parentPort;
if (parentPort !== undefined) {
  main(parentPort);
}
