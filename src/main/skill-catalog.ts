import type { AppStateStore } from './app-state';
import type { SkillsOverview } from '../shared/bridge';
import { SKILL_PREFERENCES_SECTION_VERSION } from '../shared/skill-preferences';
import {
  defaultSkillPreferences,
  mergeDiscoveredSkills,
  normalizeSkillPreferences,
} from '../shared/skills';
import type {
  CommandEntry,
  CommandType,
  SkillDiscoveryRoot,
  SkillEntry,
  SkillInvocationCounts,
  SkillPreferences,
  SkillSourceKind,
  SkillsPreferencesUpdate,
} from '../shared/skills';

export interface BuiltinSlashCommand {
  readonly name: string;
  readonly description: string;
  readonly argumentHint?: string;
}

// Mirrors pi 1.10.0 core/slash-commands.js BUILTIN_SLASH_COMMANDS, which pi does not export.
export const PI_1_10_BUILTIN_SLASH_COMMANDS: readonly BuiltinSlashCommand[] = [
  { name: 'settings', description: 'Open settings menu' },
  {
    name: 'model',
    description: 'Select model (opens selector UI)',
    argumentHint: '<provider/model>',
  },
  { name: 'tree', description: 'Navigate session tree (switch branches)' },
  { name: 'thinking', description: 'Set thinking level', argumentHint: '<level>' },
  { name: 'scoped-models', description: 'Enable/disable models for Ctrl+P cycling' },
  {
    name: 'export',
    description: 'Export session (HTML default, or specify path: .html/.jsonl)',
  },
  {
    name: 'import',
    description: 'Import a JSONL session, preserving its ID and working directory',
  },
  { name: 'share', description: 'Share session via a Radius artifact or a GitHub gist' },
  { name: 'bug', description: 'Report a bug to the Pi developers', argumentHint: '<description>' },
  { name: 'copy', description: 'Copy last agent message to clipboard' },
  { name: 'name', description: 'Set session display name' },
  { name: 'session', description: 'Show session info and stats' },
  { name: 'changelog', description: 'Show changelog entries' },
  { name: 'hotkeys', description: 'Show all keyboard shortcuts' },
  { name: 'fork', description: 'Create a new fork from a previous user message' },
  { name: 'clone', description: 'Duplicate the current session at the current position' },
  { name: 'trust', description: 'Save project trust decision for future sessions' },
  { name: 'login', description: 'Configure provider authentication', argumentHint: '<provider>' },
  { name: 'logout', description: 'Remove provider authentication' },
  { name: 'new', description: 'Start a new session' },
  { name: 'compact', description: 'Manually compact the session context' },
  { name: 'resume', description: 'Resume another session' },
  {
    name: 'reload',
    description: 'Reload keybindings, extensions, skills, prompts, themes, and context files',
  },
  { name: 'quit', description: 'Quit pi' },
];

export interface CatalogProjectSummary {
  readonly name?: string | null;
  readonly directory?: string | null;
}

export interface CatalogProjectDirectory {
  readonly directory: string;
  readonly name?: string;
}

export interface CatalogLoaderSkill {
  readonly name: string;
  readonly description: string;
  readonly filePath: string;
  readonly baseDir: string;
  readonly disableModelInvocation?: boolean;
  readonly sourceInfo?: { readonly scope?: string };
}

export interface CatalogLoaderPrompt {
  readonly name: string;
  readonly description?: string;
  readonly argumentHint?: string;
}

export interface CatalogLoaderCommand {
  readonly name?: string;
  readonly invocationName?: string;
  readonly description?: string;
}

export interface CatalogLoaderExtension {
  readonly commands?: ReadonlyMap<string, CatalogLoaderCommand> | readonly CatalogLoaderCommand[];
}

export interface CatalogResourceLoader {
  reload(): Promise<void> | void;
  getSkills(): { readonly skills?: readonly CatalogLoaderSkill[] };
  getPrompts(): { readonly prompts?: readonly CatalogLoaderPrompt[] };
  getExtensions(): { readonly extensions?: readonly CatalogLoaderExtension[] };
}

export interface CatalogRootInput {
  readonly cwd: string;
  readonly agentDir: string;
  readonly trusted: boolean;
}

export type LoadCatalogRoot = (
  input: CatalogRootInput,
) => Promise<CatalogResourceLoader> | CatalogResourceLoader;

export interface DiscoverSkillsCatalogOptions {
  readonly agentDir: string;
  readonly projectDirectories: readonly CatalogProjectSummary[];
  readonly loadRoot: LoadCatalogRoot;
  readonly resolveProjectTrusted?: (directory: string) => boolean | Promise<boolean>;
  readonly builtinCommands?: readonly BuiltinSlashCommand[];
}

export interface SkillsCatalogSnapshot {
  readonly skills: readonly SkillEntry[];
  readonly commands: readonly CommandEntry[];
}

function normalizeDirectory(directory: string): string {
  const replaced = directory.replace(/\\/gu, '/');
  const absolute = replaced.startsWith('/');
  const segments: string[] = [];
  for (const segment of replaced.split('/')) {
    if (segment.length === 0 || segment === '.') {
      continue;
    }
    if (segment === '..') {
      const last = segments.at(-1);
      if (last !== undefined && last !== '..') {
        segments.pop();
      } else if (!absolute) {
        segments.push('..');
      }
      continue;
    }
    segments.push(segment);
  }
  return `${absolute ? '/' : ''}${segments.join('/')}`;
}

function directoryBasename(directory: string): string {
  const normalized = normalizeDirectory(directory);
  const segments = normalized.split('/').filter((segment) => segment.length > 0);
  return segments.at(-1) ?? normalized;
}

export function resolveSkillProjectDirectories(
  projects: readonly CatalogProjectSummary[],
): readonly CatalogProjectDirectory[] {
  const byDirectory = new Map<string, CatalogProjectDirectory>();
  for (const project of projects) {
    const raw = typeof project.directory === 'string' ? project.directory.trim() : '';
    if (raw.length === 0) {
      continue;
    }
    const directory = normalizeDirectory(raw);
    if (directory.length === 0) {
      continue;
    }
    const name =
      typeof project.name === 'string' && project.name.trim().length > 0
        ? project.name.trim()
        : undefined;
    const existing = byDirectory.get(directory);
    if (existing === undefined) {
      byDirectory.set(directory, { directory, ...(name !== undefined ? { name } : {}) });
    } else if (existing.name === undefined && name !== undefined) {
      byDirectory.set(directory, { directory, name });
    }
  }
  return [...byDirectory.values()].sort((left, right) =>
    left.directory < right.directory ? -1 : left.directory > right.directory ? 1 : 0,
  );
}

function readLoaderSkills(loader: CatalogResourceLoader): readonly CatalogLoaderSkill[] {
  try {
    const skills: unknown = loader.getSkills().skills;
    return Array.isArray(skills) ? (skills as readonly CatalogLoaderSkill[]) : [];
  } catch (error) {
    console.error('[pocockpit] failed to read pi skills:', error);
    return [];
  }
}

function readLoaderPrompts(loader: CatalogResourceLoader): readonly CatalogLoaderPrompt[] {
  try {
    const prompts: unknown = loader.getPrompts().prompts;
    return Array.isArray(prompts) ? (prompts as readonly CatalogLoaderPrompt[]) : [];
  } catch (error) {
    console.error('[pocockpit] failed to read pi prompt templates:', error);
    return [];
  }
}

function readLoaderExtensions(loader: CatalogResourceLoader): readonly CatalogLoaderExtension[] {
  try {
    const extensions: unknown = loader.getExtensions().extensions;
    return Array.isArray(extensions) ? (extensions as readonly CatalogLoaderExtension[]) : [];
  } catch (error) {
    console.error('[pocockpit] failed to read pi extensions:', error);
    return [];
  }
}

function readExtensionCommands(extension: CatalogLoaderExtension): readonly CatalogLoaderCommand[] {
  const commands = extension.commands;
  if (commands === undefined) {
    return [];
  }
  if (Array.isArray(commands)) {
    return commands as readonly CatalogLoaderCommand[];
  }
  const values = (commands as { readonly values?: () => Iterable<CatalogLoaderCommand> }).values;
  if (typeof values !== 'function') {
    return [];
  }
  return [...values.call(commands)];
}

function skillEntryFromLoader(
  skill: CatalogLoaderSkill,
  sourceKind: SkillSourceKind,
  project?: { readonly name: string; readonly directory: string },
): SkillEntry | null {
  const name = typeof skill.name === 'string' ? skill.name.trim() : '';
  if (name.length === 0) {
    return null;
  }
  return {
    name,
    description: typeof skill.description === 'string' ? skill.description : '',
    filePath: typeof skill.filePath === 'string' ? skill.filePath : '',
    baseDir: typeof skill.baseDir === 'string' ? skill.baseDir : '',
    sourceKind,
    ...(sourceKind === 'project' && project !== undefined
      ? { projectName: project.name, projectDirectory: project.directory }
      : {}),
    disableModelInvocation: skill.disableModelInvocation === true,
  };
}

function collectSkills(
  loader: CatalogResourceLoader,
  scope: 'user' | 'project',
  sourceKind: SkillSourceKind,
  project?: { readonly name: string; readonly directory: string },
): readonly SkillEntry[] {
  const skills: SkillEntry[] = [];
  for (const skill of readLoaderSkills(loader)) {
    const skillScope = skill.sourceInfo?.scope;
    if (skillScope !== scope) {
      continue;
    }
    const entry = skillEntryFromLoader(skill, sourceKind, project);
    if (entry !== null) {
      skills.push(entry);
    }
  }
  return skills;
}

function commandEntry(
  nameValue: unknown,
  descriptionValue: unknown,
  argumentHintValue: unknown,
  commandType: CommandType,
): CommandEntry | null {
  const name = typeof nameValue === 'string' ? nameValue.trim() : '';
  if (name.length === 0 || name.startsWith('skill:')) {
    return null;
  }
  const description = typeof descriptionValue === 'string' ? descriptionValue.trim() : '';
  const argumentHint = typeof argumentHintValue === 'string' ? argumentHintValue.trim() : '';
  return {
    name,
    ...(description.length > 0 ? { description } : {}),
    ...(argumentHint.length > 0 ? { argumentHint } : {}),
    commandType,
  };
}

function collectPromptCommands(loader: CatalogResourceLoader): readonly CommandEntry[] {
  const commands: CommandEntry[] = [];
  for (const prompt of readLoaderPrompts(loader)) {
    const entry = commandEntry(prompt.name, prompt.description, prompt.argumentHint, 'prompt');
    if (entry !== null) {
      commands.push(entry);
    }
  }
  return commands;
}

function collectExtensionCommands(
  loader: CatalogResourceLoader,
  builtinNames: ReadonlySet<string>,
): readonly CommandEntry[] {
  const commands: CommandEntry[] = [];
  for (const extension of readLoaderExtensions(loader)) {
    for (const command of readExtensionCommands(extension)) {
      const registeredName = typeof command.name === 'string' ? command.name.trim() : '';
      if (registeredName.length > 0 && builtinNames.has(registeredName)) {
        continue;
      }
      const invocationName =
        typeof command.invocationName === 'string' && command.invocationName.trim().length > 0
          ? command.invocationName
          : registeredName;
      const entry = commandEntry(invocationName, command.description, undefined, 'extension');
      if (entry !== null) {
        commands.push(entry);
      }
    }
  }
  return commands;
}

async function loadRootSafely(
  loadRoot: LoadCatalogRoot,
  input: CatalogRootInput,
): Promise<CatalogResourceLoader | null> {
  try {
    const loader = await loadRoot(input);
    await loader.reload();
    return loader;
  } catch (error) {
    console.error(`[pocockpit] failed to load pi resources from ${input.cwd}:`, error);
    return null;
  }
}

async function defaultResolveProjectTrusted(agentDir: string, directory: string): Promise<boolean> {
  try {
    const pi = await import('@earendil-works/pi-coding-agent');
    const trustStore = new pi.ProjectTrustStore(agentDir);
    return trustStore.get(directory) ?? !pi.hasTrustRequiringProjectResources(directory);
  } catch (error) {
    console.error('[pocockpit] failed to resolve Project trust:', error);
    return false;
  }
}

function patchLoaderPackageManager(loader: unknown): void {
  const holder = loader as { packageManager?: unknown };
  const packageManager = holder.packageManager;
  if (typeof packageManager !== 'object' || packageManager === null) {
    return;
  }
  const resolveSource = (packageManager as { readonly resolve?: unknown }).resolve;
  if (typeof resolveSource !== 'function') {
    return;
  }
  holder.packageManager = new Proxy(packageManager, {
    get(target, property, receiver) {
      if (property === 'resolve') {
        return () =>
          Reflect.apply(resolveSource as (...args: unknown[]) => unknown, target, [
            () => Promise.resolve('skip' as const),
          ]);
      }
      const value: unknown = Reflect.get(target, property, receiver);
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}

export function createDefaultCatalogLoader(): LoadCatalogRoot {
  return async (input) => {
    const pi = await import('@earendil-works/pi-coding-agent');
    const settingsManager = pi.SettingsManager.create(input.cwd, input.agentDir, {
      projectTrusted: input.trusted,
    });
    const loader = new pi.DefaultResourceLoader({
      cwd: input.cwd,
      agentDir: input.agentDir,
      settingsManager,
      noThemes: true,
      noContextFiles: true,
    });
    patchLoaderPackageManager(loader);
    return loader;
  };
}

export async function discoverSkillsCatalog(
  options: DiscoverSkillsCatalogOptions,
): Promise<SkillsCatalogSnapshot> {
  const directories = resolveSkillProjectDirectories(options.projectDirectories);
  const resolveTrust =
    options.resolveProjectTrusted ??
    ((directory: string) => defaultResolveProjectTrusted(options.agentDir, directory));
  const builtinMetadata = options.builtinCommands ?? PI_1_10_BUILTIN_SLASH_COMMANDS;
  const builtinNames = new Set(builtinMetadata.map((command) => command.name));
  const roots: SkillDiscoveryRoot[] = [];
  const promptCommands: CommandEntry[] = [];
  const extensionCommands: CommandEntry[] = [];

  const userLoader = await loadRootSafely(options.loadRoot, {
    cwd: options.agentDir,
    agentDir: options.agentDir,
    trusted: true,
  });
  if (userLoader !== null) {
    roots.push({
      sourceKind: 'user',
      skills: collectSkills(userLoader, 'user', 'user'),
    });
    promptCommands.push(...collectPromptCommands(userLoader));
    extensionCommands.push(...collectExtensionCommands(userLoader, builtinNames));
  }

  for (const entry of directories) {
    const trusted = await resolveTrust(entry.directory);
    const loader = await loadRootSafely(options.loadRoot, {
      cwd: entry.directory,
      agentDir: options.agentDir,
      trusted,
    });
    if (loader === null) {
      continue;
    }
    roots.push({
      sourceKind: 'project',
      projectName: entry.name ?? directoryBasename(entry.directory),
      projectDirectory: entry.directory,
      skills: trusted
        ? collectSkills(loader, 'project', 'project', {
            name: entry.name ?? directoryBasename(entry.directory),
            directory: entry.directory,
          })
        : [],
    });
    if (trusted) {
      promptCommands.push(...collectPromptCommands(loader));
      extensionCommands.push(...collectExtensionCommands(loader, builtinNames));
    }
  }

  const commands: CommandEntry[] = [];
  const seenCommands = new Set<string>();
  const addCommand = (entry: CommandEntry): void => {
    if (seenCommands.has(entry.name)) {
      return;
    }
    seenCommands.add(entry.name);
    commands.push(entry);
  };
  for (const builtin of builtinMetadata) {
    const entry = commandEntry(builtin.name, builtin.description, builtin.argumentHint, 'builtin');
    if (entry !== null) {
      addCommand(entry);
    }
  }
  for (const prompt of promptCommands) {
    addCommand(prompt);
  }
  for (const extension of extensionCommands) {
    addCommand(extension);
  }

  return {
    skills: mergeDiscoveredSkills(roots),
    commands,
  };
}

export interface SkillsCatalogServiceDeps {
  readonly appState: Pick<AppStateStore, 'getSkillPreferences' | 'saveSkillPreferences'>;
  readonly getProjectDirectories: () => readonly CatalogProjectSummary[];
  readonly agentDir: string;
  readonly loadRoot?: LoadCatalogRoot;
  readonly resolveProjectTrusted?: (directory: string) => boolean | Promise<boolean>;
  readonly builtinCommands?: readonly BuiltinSlashCommand[];
  readonly getCounts?: () =>
    | Readonly<Record<string, SkillInvocationCounts>>
    | Promise<Readonly<Record<string, SkillInvocationCounts>>>;
}

export interface SkillsCatalogService {
  getOverview(): Promise<SkillsOverview>;
  updatePreferences(update: SkillsPreferencesUpdate): Promise<SkillsOverview>;
  peekOverview(): Promise<SkillsOverview | null>;
  getKnownSkills(): readonly SkillEntry[];
}

function applyPreferencesUpdate(
  current: SkillPreferences,
  update: SkillsPreferencesUpdate,
): SkillPreferences {
  if (update.type === 'order') {
    return normalizeSkillPreferences({ ...current, order: update.order });
  }
  if (update.type === 'window') {
    return normalizeSkillPreferences({ ...current, window: update.window });
  }
  if (update.type === 'toggle') {
    const disabled = new Set(current.disabledSkills);
    if (update.enabled) {
      disabled.delete(update.name.trim());
    } else {
      disabled.add(update.name.trim());
    }
    return normalizeSkillPreferences({ ...current, disabledSkills: [...disabled] });
  }
  return normalizeSkillPreferences({ ...current, disabledSkills: update.disabledSkills });
}

export function createSkillsCatalogService(deps: SkillsCatalogServiceDeps): SkillsCatalogService {
  const loadRoot = deps.loadRoot ?? createDefaultCatalogLoader();
  const getCounts = deps.getCounts ?? (() => ({}));
  let latestCatalog: SkillsCatalogSnapshot | null = null;

  const readPreferences = (): SkillPreferences =>
    normalizeSkillPreferences(deps.appState.getSkillPreferences() ?? defaultSkillPreferences());

  const discover = async (): Promise<SkillsCatalogSnapshot> => {
    const catalog = await discoverSkillsCatalog({
      agentDir: deps.agentDir,
      projectDirectories: deps.getProjectDirectories(),
      loadRoot,
      ...(deps.resolveProjectTrusted !== undefined
        ? { resolveProjectTrusted: deps.resolveProjectTrusted }
        : {}),
      ...(deps.builtinCommands !== undefined ? { builtinCommands: deps.builtinCommands } : {}),
    });
    latestCatalog = catalog;
    return catalog;
  };

  const readCounts = async (): Promise<Readonly<Record<string, SkillInvocationCounts>>> => {
    try {
      return await Promise.resolve(getCounts());
    } catch (error) {
      console.error('[pocockpit] failed to read skill invocation counts:', error);
      return {};
    }
  };

  const buildOverview = (
    preferences: SkillPreferences,
    catalog: SkillsCatalogSnapshot,
    counts: Readonly<Record<string, SkillInvocationCounts>>,
  ): SkillsOverview => ({
    preferences,
    skills: catalog.skills,
    commands: catalog.commands,
    counts: { ...counts },
  });

  return {
    async getOverview() {
      const catalog = await discover();
      return buildOverview(readPreferences(), catalog, await readCounts());
    },
    async updatePreferences(update) {
      const next = applyPreferencesUpdate(readPreferences(), update);
      deps.appState.saveSkillPreferences({
        version: SKILL_PREFERENCES_SECTION_VERSION,
        order: next.order,
        window: next.window,
        disabledSkills: next.disabledSkills,
      });
      const catalog = latestCatalog ?? (await discover());
      return buildOverview(next, catalog, await readCounts());
    },
    async peekOverview() {
      if (latestCatalog === null) {
        return null;
      }
      return buildOverview(readPreferences(), latestCatalog, await readCounts());
    },
    getKnownSkills() {
      return latestCatalog?.skills ?? [];
    },
  };
}
