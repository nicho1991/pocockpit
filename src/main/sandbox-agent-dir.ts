import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { SANDBOX_TOOL_NAMES } from '../shared/sandbox-agent';
import { isRecord } from '../shared/record';

export interface SandboxAgentDirOptions {
  readonly sourceAgentDir: string;
  readonly cwd: string;
  readonly overlayRoot?: string;
  readonly packageRoot?: string;
}

export interface SandboxAgentDir {
  readonly path: string;
  dispose(): void;
}

interface AgentDefinitionTools {
  readonly name: string;
  readonly tools: readonly string[];
}

function readSourceSettings(sourceAgentDir: string): Record<string, unknown> {
  const settingsPath = join(sourceAgentDir, 'settings.json');
  if (!existsSync(settingsPath)) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(readFileSync(settingsPath, 'utf8'));
    return isRecord(parsed) ? { ...parsed } : {};
  } catch {
    return {};
  }
}

function linkAgentDirEntries(sourceAgentDir: string, overlayDir: string): void {
  let entries: string[];
  try {
    entries = readdirSync(sourceAgentDir);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry === 'settings.json') {
      continue;
    }
    const source = join(sourceAgentDir, entry);
    const target = join(overlayDir, entry);
    try {
      const stat = lstatSync(source);
      if (stat.isDirectory()) {
        symlinkSync(source, target, 'dir');
      } else if (stat.isFile()) {
        copyFileSync(source, target);
      }
    } catch {
      // Entries that cannot be mirrored are skipped; the Session still runs without them.
    }
  }
}

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function parseFrontmatterTools(text: string): AgentDefinitionTools | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(text);
  if (match === null) {
    return null;
  }
  const lines = (match[1] ?? '').split(/\r?\n/u);
  let name = '';
  let tools: string[] | null = null;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    const field = /^([A-Za-z0-9_-]+):\s*(.*)$/u.exec(line);
    if (field === null) {
      continue;
    }
    const key = field[1];
    const rest = (field[2] ?? '').trim();
    if (key === 'name' && rest.length > 0) {
      name = stripQuotes(rest);
    }
    if (key !== 'tools') {
      continue;
    }
    if (rest.startsWith('[') && rest.endsWith(']')) {
      tools = rest
        .slice(1, -1)
        .split(',')
        .map((entry) => stripQuotes(entry))
        .filter((entry) => entry.length > 0);
      continue;
    }
    if (rest.length > 0) {
      tools = rest
        .split(',')
        .map((entry) => stripQuotes(entry))
        .filter((entry) => entry.length > 0);
      continue;
    }
    const block: string[] = [];
    for (let next = index + 1; next < lines.length; next += 1) {
      const item = /^\s+-\s+(.*)$/u.exec(lines[next] ?? '');
      if (item === null) {
        break;
      }
      const value = stripQuotes(item[1] ?? '');
      if (value.length > 0) {
        block.push(value);
      }
    }
    tools = block;
  }
  return name.length > 0 && tools !== null ? { name, tools } : null;
}

function readAgentDefinitionFiles(
  directory: string,
): readonly { readonly name: string; readonly tools: readonly string[] }[] {
  let entries: string[];
  try {
    entries = readdirSync(directory);
  } catch {
    return [];
  }
  const result: { readonly name: string; readonly tools: readonly string[] }[] = [];
  for (const entry of entries) {
    if (!entry.endsWith('.md')) {
      continue;
    }
    try {
      const parsed = parseFrontmatterTools(readFileSync(join(directory, entry), 'utf8'));
      if (parsed !== null) {
        result.push(parsed);
      }
    } catch {
      // Unreadable agent definitions keep their existing behavior.
    }
  }
  return result;
}

function findPackageRoot(packageName: string): string | undefined {
  let directory = __dirname;
  for (;;) {
    const candidate = join(directory, 'node_modules', packageName);
    if (existsSync(join(candidate, 'package.json'))) {
      return candidate;
    }
    const parent = dirname(directory);
    if (parent === directory) {
      return undefined;
    }
    directory = parent;
  }
}

function findProjectRoot(cwd: string): string | null {
  let directory = cwd;
  for (;;) {
    if (existsSync(join(directory, '.pi')) || existsSync(join(directory, '.agents'))) {
      return directory;
    }
    const parent = dirname(directory);
    if (parent === directory) {
      return null;
    }
    directory = parent;
  }
}

function agentDefinitionDirs(sourceAgentDir: string, cwd: string, packageRoot?: string): string[] {
  const directories: string[] = [];
  const subagentsPackage = packageRoot ?? findPackageRoot('pi-subagents');
  if (subagentsPackage !== undefined) {
    directories.push(join(subagentsPackage, 'agents'));
  }
  directories.push(join(sourceAgentDir, 'agents'), join(homedir(), '.agents'));
  const projectRoot = findProjectRoot(cwd);
  if (projectRoot !== null) {
    directories.push(join(projectRoot, '.agents'), join(projectRoot, '.pi', 'agents'));
  }
  return directories;
}

function toolsForAgent(
  definitionTools: readonly string[],
  existingOverride: unknown,
): readonly string[] | null {
  if (isRecord(existingOverride)) {
    const overrideTools = existingOverride['tools'];
    if (overrideTools === false || overrideTools === 'inherit') {
      return null;
    }
    if (Array.isArray(overrideTools)) {
      const base = overrideTools.filter((entry): entry is string => typeof entry === 'string');
      return [...new Set([...base, ...SANDBOX_TOOL_NAMES])];
    }
  }
  if (definitionTools.length === 0) {
    return null;
  }
  return [...new Set([...definitionTools, ...SANDBOX_TOOL_NAMES])];
}

function mergeSubagentOverrides(
  settings: Record<string, unknown>,
  definitions: readonly { readonly name: string; readonly tools: readonly string[] }[],
): Record<string, unknown> {
  const existingSubagents = isRecord(settings['subagents']) ? settings['subagents'] : {};
  const existingOverrides = isRecord(existingSubagents['agentOverrides'])
    ? { ...existingSubagents['agentOverrides'] }
    : {};
  for (const definition of definitions) {
    const existingOverride = existingOverrides[definition.name];
    const tools = toolsForAgent(definition.tools, existingOverride);
    if (tools === null) {
      continue;
    }
    const existing = isRecord(existingOverride) ? existingOverride : {};
    existingOverrides[definition.name] = { ...existing, tools };
  }
  return {
    ...settings,
    subagents: { ...existingSubagents, agentOverrides: existingOverrides },
  };
}

export function prepareSandboxAgentDir(options: SandboxAgentDirOptions): SandboxAgentDir {
  const overlayRoot = options.overlayRoot ?? tmpdir();
  mkdirSync(overlayRoot, { recursive: true });
  const overlayDir = mkdtempSync(join(overlayRoot, 'pocockpit-agent-'));
  const previousAgentDir = process.env['PI_CODING_AGENT_DIR'];
  linkAgentDirEntries(options.sourceAgentDir, overlayDir);
  const baseSettings = readSourceSettings(options.sourceAgentDir);
  const definitions = agentDefinitionDirs(
    options.sourceAgentDir,
    options.cwd,
    options.packageRoot,
  ).flatMap((directory) => readAgentDefinitionFiles(directory));
  const merged = mergeSubagentOverrides(baseSettings, definitions);
  writeFileSync(join(overlayDir, 'settings.json'), `${JSON.stringify(merged, null, 2)}\n`, {
    mode: 0o600,
  });
  process.env['PI_CODING_AGENT_DIR'] = overlayDir;
  let disposed = false;
  return {
    path: overlayDir,
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      if (process.env['PI_CODING_AGENT_DIR'] === overlayDir) {
        if (previousAgentDir === undefined) {
          delete process.env['PI_CODING_AGENT_DIR'];
        } else {
          process.env['PI_CODING_AGENT_DIR'] = previousAgentDir;
        }
      }
      rmSync(overlayDir, { recursive: true, force: true });
    },
  };
}
