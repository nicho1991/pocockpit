import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { SANDBOX_TOOL_NAMES } from '../shared/sandbox-agent';
import { isRecord } from '../shared/record';
import { PROJECT_TLDR_AGENT_FILE_NAME, PROJECT_TLDR_AGENT_MARKDOWN } from './project-tldr-agent';

export interface SandboxAgentDirOptions {
  readonly sourceAgentDir: string;
  readonly cwd: string;
  readonly overlayRoot?: string;
  readonly packageRoot?: string;
}

export interface SandboxAgentDir {
  readonly path: string;
  readonly selfCheckIssues: readonly string[];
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
  let text: string;
  try {
    text = readFileSync(settingsPath, 'utf8');
  } catch (error) {
    throw new Error(`Agent settings could not be read: ${String(error)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Agent settings.json is not valid JSON');
  }
  if (!isRecord(parsed)) {
    throw new Error('Agent settings.json must contain a JSON object');
  }
  return { ...parsed };
}

function linkAgentDirEntries(sourceAgentDir: string, overlayDir: string): void {
  mkdirSync(join(sourceAgentDir, 'sessions'), { recursive: true });
  let entries: string[];
  try {
    entries = readdirSync(sourceAgentDir);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry === 'settings.json' || entry === 'agents') {
      continue;
    }
    const source = join(sourceAgentDir, entry);
    const target = join(overlayDir, entry);
    try {
      const stat = lstatSync(source);
      symlinkSync(source, target, stat.isDirectory() ? 'dir' : 'file');
    } catch {
      continue;
    }
  }
}

function populateOverlayAgentsDir(sourceAgentDir: string, overlayDir: string): void {
  const overlayAgentsDir = join(overlayDir, 'agents');
  mkdirSync(overlayAgentsDir, { recursive: true });
  const sourceAgentsDir = join(sourceAgentDir, 'agents');
  let entries: string[] = [];
  try {
    entries = readdirSync(sourceAgentsDir);
  } catch {
    entries = [];
  }
  for (const entry of entries) {
    if (entry === PROJECT_TLDR_AGENT_FILE_NAME) {
      continue;
    }
    const source = join(sourceAgentsDir, entry);
    const target = join(overlayAgentsDir, entry);
    try {
      const stat = lstatSync(source);
      symlinkSync(source, target, stat.isDirectory() ? 'dir' : 'file');
    } catch {
      continue;
    }
  }
  writeFileSync(join(overlayAgentsDir, PROJECT_TLDR_AGENT_FILE_NAME), PROJECT_TLDR_AGENT_MARKDOWN);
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

function readAgentDefinitionFiles(directory: string): readonly AgentDefinitionTools[] {
  let entries: string[];
  try {
    entries = readdirSync(directory);
  } catch {
    return [];
  }
  const result: AgentDefinitionTools[] = [];
  for (const entry of entries) {
    if (!entry.endsWith('.md')) {
      continue;
    }
    let parsed: AgentDefinitionTools | null;
    try {
      parsed = parseFrontmatterTools(readFileSync(join(directory, entry), 'utf8'));
    } catch {
      continue;
    }
    if (parsed !== null) {
      result.push(parsed);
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

function findAgentRoot(cwd: string): string | null {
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
  const agentRoot = findAgentRoot(cwd);
  if (agentRoot !== null) {
    directories.push(join(agentRoot, '.agents'), join(agentRoot, '.pi', 'agents'));
  }
  return directories;
}

const SANDBOX_TOOL_NAME_SET = new Set<string>(SANDBOX_TOOL_NAMES);

function isSandboxToolName(value: string): boolean {
  return SANDBOX_TOOL_NAME_SET.has(value);
}

function withSandboxTools(base: readonly string[]): readonly string[] {
  return [...new Set([...base, ...SANDBOX_TOOL_NAMES])];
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
      return base.some(isSandboxToolName) ? withSandboxTools(base) : null;
    }
  }
  if (definitionTools.length === 0) {
    return null;
  }
  // Sandbox tools are opt-in for explicit allowlists: background and detached
  // children do not load the process-local sandbox child extension, so an
  // injected sandbox_* entry would make every launch fail availability checks.
  if (!definitionTools.some(isSandboxToolName)) {
    return null;
  }
  return withSandboxTools(definitionTools);
}

function mergeSubagentOverrides(
  settings: Record<string, unknown>,
  definitions: readonly AgentDefinitionTools[],
): Record<string, unknown> {
  const existingSubagents = isRecord(settings['subagents']) ? settings['subagents'] : {};
  const existingOverrides = isRecord(existingSubagents['agentOverrides'])
    ? { ...existingSubagents['agentOverrides'] }
    : {};
  const winning = new Map<string, AgentDefinitionTools>();
  for (const definition of definitions) {
    winning.set(definition.name, definition);
  }
  for (const [name, definition] of winning) {
    const existingOverride = existingOverrides[name];
    const tools = toolsForAgent(definition.tools, existingOverride);
    if (tools === null) {
      continue;
    }
    const existing = isRecord(existingOverride) ? existingOverride : {};
    existingOverrides[name] = { ...existing, tools };
  }
  return {
    ...settings,
    subagents: { ...existingSubagents, agentOverrides: existingOverrides },
  };
}

function selfCheckSandboxOverlay(
  settings: Record<string, unknown>,
  definitions: readonly AgentDefinitionTools[],
  baseSettings: Record<string, unknown>,
): readonly string[] {
  const issues: string[] = [];
  const subagents = isRecord(settings['subagents']) ? settings['subagents'] : {};
  const overrides = isRecord(subagents['agentOverrides']) ? subagents['agentOverrides'] : {};
  const baseSubagents = isRecord(baseSettings['subagents']) ? baseSettings['subagents'] : {};
  const baseOverrides = isRecord(baseSubagents['agentOverrides'])
    ? baseSubagents['agentOverrides']
    : {};
  const definitionsByName = new Map(definitions.map((definition) => [definition.name, definition]));
  const validSandboxList = SANDBOX_TOOL_NAMES.join(', ');
  for (const [agent, rawOverride] of Object.entries(overrides)) {
    if (!isRecord(rawOverride)) {
      continue;
    }
    const tools = rawOverride['tools'];
    if (tools === undefined || tools === false || tools === 'inherit') {
      continue;
    }
    if (!Array.isArray(tools)) {
      issues.push(
        `Agent '${agent}' has invalid subagents.agentOverrides.tools; use false, "inherit", or an array of tool names.`,
      );
      continue;
    }
    if (tools.some((entry) => typeof entry !== 'string' || entry.length === 0)) {
      issues.push(
        `Agent '${agent}' has a non-string or empty entry in tools; list non-empty tool names only.`,
      );
      continue;
    }
    const names = tools as readonly string[];
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const name of names) {
      if (seen.has(name)) {
        duplicates.add(name);
      } else {
        seen.add(name);
      }
    }
    if (duplicates.size > 0) {
      issues.push(
        `Agent '${agent}' lists duplicate tool ${[...duplicates].map((name) => `'${name}'`).join(', ')}; dedupe its tools allowlist.`,
      );
    }
    const unknownSandbox = names.filter(
      (name) => name.startsWith('sandbox_') && !SANDBOX_TOOL_NAME_SET.has(name),
    );
    if (unknownSandbox.length > 0) {
      issues.push(
        `Agent '${agent}' lists unknown Sandbox tool ${unknownSandbox.map((name) => `'${name}'`).join(', ')}; valid Sandbox tools are: ${validSandboxList}.`,
      );
    }
    if (names.some(isSandboxToolName)) {
      const missing = SANDBOX_TOOL_NAMES.filter((name) => !seen.has(name));
      if (missing.length > 0) {
        issues.push(
          `Agent '${agent}' lists only part of the Sandbox toolset (missing: ${missing.join(', ')}); list all Sandbox tools or none.`,
        );
      }
      const definition = definitionsByName.get(agent);
      const baseOverride = baseOverrides[agent];
      const baseTools =
        isRecord(baseOverride) && Array.isArray(baseOverride['tools'])
          ? baseOverride['tools'].filter((entry): entry is string => typeof entry === 'string')
          : [];
      const optedIn =
        (definition?.tools.some(isSandboxToolName) ?? false) || baseTools.some(isSandboxToolName);
      if (!optedIn) {
        issues.push(
          `Agent '${agent}' lists Sandbox tools in its strict allowlist without opting in; remove them or declare at least one sandbox_* tool in its definition or tools override. Background and detached children without the pocockpit-sandbox extension reject them.`,
        );
      }
    }
  }
  return issues;
}

function applySettingsChanges(
  target: Record<string, unknown>,
  base: Record<string, unknown>,
  next: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...target };
  for (const [key, value] of Object.entries(next)) {
    const baseValue = base[key];
    if (isRecord(value) && isRecord(baseValue)) {
      const targetValue = isRecord(result[key]) ? result[key] : {};
      const nextValue = applySettingsChanges(targetValue, baseValue, value);
      if (JSON.stringify(nextValue) !== JSON.stringify(targetValue)) {
        result[key] = nextValue;
      }
    } else if (JSON.stringify(value) !== JSON.stringify(baseValue)) {
      result[key] = value;
    }
  }
  for (const key of Object.keys(base)) {
    if (!(key in next)) {
      Reflect.deleteProperty(result, key);
    }
  }
  return result;
}

function writeSettingsAtomically(filePath: string, settings: Record<string, unknown>): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const temp = join(
    dirname(filePath),
    `.${String(process.pid)}-${Math.random().toString(36).slice(2)}.tmp`,
  );
  writeFileSync(temp, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  renameSync(temp, filePath);
}

function persistOverlaySettings(
  sourceAgentDir: string,
  writtenSettings: Record<string, unknown>,
  overlaySettings: unknown,
): void {
  if (!isRecord(overlaySettings)) {
    return;
  }
  if (JSON.stringify(overlaySettings) === JSON.stringify(writtenSettings)) {
    return;
  }
  const realPath = join(sourceAgentDir, 'settings.json');
  let currentReal: Record<string, unknown>;
  try {
    currentReal = readSourceSettings(sourceAgentDir);
  } catch {
    return;
  }
  const merged = applySettingsChanges(currentReal, writtenSettings, overlaySettings);
  try {
    writeSettingsAtomically(realPath, merged);
  } catch (error) {
    console.error('[pocockpit] failed to persist subagent settings changes:', error);
  }
}

export function prepareSandboxAgentDir(options: SandboxAgentDirOptions): SandboxAgentDir {
  const baseSettings = readSourceSettings(options.sourceAgentDir);
  const overlayRoot = options.overlayRoot ?? tmpdir();
  mkdirSync(overlayRoot, { recursive: true });
  const overlayDir = mkdtempSync(join(overlayRoot, 'pocockpit-agent-'));
  const previousAgentDir = process.env['PI_CODING_AGENT_DIR'];
  linkAgentDirEntries(options.sourceAgentDir, overlayDir);
  populateOverlayAgentsDir(options.sourceAgentDir, overlayDir);
  const bundledDefinition = parseFrontmatterTools(PROJECT_TLDR_AGENT_MARKDOWN);
  const definitions = [
    ...agentDefinitionDirs(options.sourceAgentDir, options.cwd, options.packageRoot).flatMap(
      (directory) => readAgentDefinitionFiles(directory),
    ),
    ...(bundledDefinition === null ? [] : [bundledDefinition]),
  ];
  const writtenSettings = mergeSubagentOverrides(baseSettings, definitions);
  const selfCheckIssues = selfCheckSandboxOverlay(writtenSettings, definitions, baseSettings);
  for (const issue of selfCheckIssues) {
    console.warn(`[pocockpit] Sandbox subagent self-check: ${issue}`);
  }
  writeFileSync(
    join(overlayDir, 'settings.json'),
    `${JSON.stringify(writtenSettings, null, 2)}\n`,
    {
      mode: 0o600,
    },
  );
  process.env['PI_CODING_AGENT_DIR'] = overlayDir;
  let disposed = false;
  return {
    path: overlayDir,
    selfCheckIssues,
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      let overlaySettings: unknown = null;
      try {
        overlaySettings = JSON.parse(readFileSync(join(overlayDir, 'settings.json'), 'utf8'));
      } catch {
        overlaySettings = null;
      }
      persistOverlaySettings(options.sourceAgentDir, writtenSettings, overlaySettings);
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
