import type { ParentPort } from 'electron';
import { existsSync, mkdirSync } from 'node:fs';

import { errorMessage } from './error-message';
import { preparePiEnvironment } from './pi-runtime';
import {
  parseProjectTldrWriterRunMessage,
  unwrapUtilityMessage,
} from './project-tldr-writer-protocol';

const WRITER_SYSTEM_PROMPT =
  'You write the Project TLDR for a Pocockpit Project. Return only one plain present-tense paragraph, with no heading, label, markdown, bullets, or commentary.';

export async function runProjectTldrWriterPrompt(
  prompt: string,
  requestedCwd: string | null,
): Promise<string> {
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

export interface ProjectTldrWriterPort {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (event: unknown) => void): void;
}

export interface ProjectTldrWriterMainDeps {
  readonly runPrompt?: (prompt: string, cwd: string | null) => Promise<string>;
  readonly exit?: (code: number) => void;
}

export function startProjectTldrWriter(
  parentPort: ProjectTldrWriterPort,
  deps: ProjectTldrWriterMainDeps = {},
): void {
  const runPrompt = deps.runPrompt ?? runProjectTldrWriterPrompt;
  const exit = deps.exit ?? ((code: number) => process.exit(code));
  const post = (message: unknown): void => {
    try {
      parentPort.postMessage(message);
    } catch {
      // The main process may already be gone.
    }
  };
  parentPort.on('message', (event: unknown) => {
    const message = parseProjectTldrWriterRunMessage(unwrapUtilityMessage(event));
    if (message === null) {
      return;
    }
    void runPrompt(message.prompt, message.cwd).then(
      (text) => {
        post({ type: 'result', text });
        setTimeout(() => {
          exit(0);
        }, 0);
      },
      (error: unknown) => {
        post({ type: 'error', message: errorMessage(error) });
        setTimeout(() => {
          exit(1);
        }, 0);
      },
    );
  });
}

const parentPort = (process as unknown as { readonly parentPort?: ParentPort }).parentPort;
if (parentPort !== undefined) {
  startProjectTldrWriter(parentPort);
}
