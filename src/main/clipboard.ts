import { clipboard } from 'electron';
import type { BrowserWindow, IpcMain, WebContents } from 'electron';
import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';

import { IPC_CHANNELS, isClipboardText } from '../shared/bridge';

const CLIPBOARD_COMMAND_TIMEOUT_MS = 3000;
const MAX_CLIPBOARD_BUFFER_BYTES = 8 * 1024 * 1024;

interface ClipboardCommandResult {
  readonly ok: boolean;
  readonly output: string;
}

// Electron main inherits the Wayland env, so pi's /copy and this bridge share the same wl-clipboard tools.
export function hasWaylandClipboard(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env['WAYLAND_DISPLAY']);
}

export async function readClipboardText(env: NodeJS.ProcessEnv = process.env): Promise<string> {
  if (hasWaylandClipboard(env)) {
    const result = await runClipboardCommand('wl-paste', ['--no-newline', '--type', 'text']);
    if (result.ok) {
      return result.output;
    }
  }
  return clipboard.readText();
}

export async function writeClipboardText(
  text: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  if (hasWaylandClipboard(env) && text.length > 0) {
    const result = await runClipboardCommand('wl-copy', ['-t', 'text/plain'], text);
    if (result.ok) {
      return;
    }
  }
  await clipboard.writeText(text);
}

export function registerClipboardBridge(ipc: IpcMain, getWindow: () => BrowserWindow | null): void {
  ipc.on(IPC_CHANNELS.clipboardWriteText, (event, payload: unknown) => {
    if (
      !isFromWindow(event.sender, getWindow()) ||
      !isClipboardText(payload) ||
      payload.length === 0
    ) {
      return;
    }
    void writeClipboardText(payload).catch((error: unknown) => {
      console.error('[pocockpit] failed to write the clipboard:', error);
    });
  });

  ipc.handle(IPC_CHANNELS.clipboardReadText, async (event) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return null;
    }
    try {
      return await readClipboardText();
    } catch (error: unknown) {
      console.error('[pocockpit] failed to read the clipboard:', error);
      return null;
    }
  });
}

function runClipboardCommand(
  command: string,
  args: readonly string[],
  input?: string,
): Promise<ClipboardCommandResult> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawn(command, args, {
        cwd: '/',
        // wl-copy daemonises and keeps stdio open: no output pipes, and detach it from the app's group.
        detached: process.platform !== 'win32',
        stdio: input === undefined ? ['ignore', 'pipe', 'ignore'] : ['pipe', 'ignore', 'ignore'],
      });
    } catch {
      resolve({ ok: false, output: '' });
      return;
    }

    const chunks: Buffer[] = [];
    let length = 0;
    let timer: NodeJS.Timeout | null = null;
    let settled = false;
    const finish = (ok: boolean): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer !== null) {
        clearTimeout(timer);
      }
      resolve({ ok, output: ok ? Buffer.concat(chunks, length).toString('utf8') : '' });
    };

    timer = setTimeout(() => {
      child.kill('SIGKILL');
      child.stdout?.destroy();
      child.stdin?.destroy();
      finish(false);
    }, CLIPBOARD_COMMAND_TIMEOUT_MS);

    child.once('error', () => {
      finish(false);
    });
    child.once('close', (code) => {
      finish(code === 0);
    });
    child.stdout?.on('data', (chunk: Buffer) => {
      if (settled) {
        return;
      }
      length += chunk.length;
      if (length > MAX_CLIPBOARD_BUFFER_BYTES) {
        child.kill('SIGKILL');
        finish(false);
        return;
      }
      chunks.push(chunk);
    });
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(input);
  });
}

function isFromWindow(sender: WebContents, window: BrowserWindow | null): boolean {
  return window?.webContents === sender;
}
