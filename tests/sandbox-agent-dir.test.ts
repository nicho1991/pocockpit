import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { prepareSandboxAgentDir } from '../src/main/sandbox-agent-dir';
import { PROJECT_TLDR_AGENT_MARKDOWN } from '../src/main/project-tldr-agent';
import { SANDBOX_TOOL_NAMES } from '../src/shared/sandbox-agent';

const cleanups: (() => void)[] = [];
const packageRoot = path.resolve('node_modules/pi-subagents');

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

function tempDir(prefix: string): string {
  const directory = mkdtempSync(path.join(tmpdir(), prefix));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

function writeAgent(directory: string, fileName: string, contents: string): void {
  const target = path.join(directory, fileName);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, contents);
}

interface DiscoveredAgentLike {
  readonly name: string;
  readonly description?: string;
  readonly tools?: readonly string[];
  readonly systemPromptMode?: string;
  readonly inheritProjectContext?: boolean;
  readonly inheritSkills?: boolean;
  readonly systemPrompt?: string;
  readonly thinking?: string | boolean;
}

interface AgentsModule {
  discoverAgents(
    cwd: string,
    scope: string,
    preferredModelProvider?: string,
    options?: { readonly globalNpmRoot?: string | null },
  ): { readonly agents: DiscoveredAgentLike[] };
  clearAgentDiscoveryCache(): void;
}

async function importPiSubagentsAgents(): Promise<AgentsModule> {
  const modulePath = path.join(packageRoot, 'src/agents/agents.js');
  return (await import(pathToFileURL(modulePath).href)) as AgentsModule;
}

describe('Sandbox subagent agent-dir overlay', () => {
  it('adds the Sandbox tools to builtin, user and project direct allowlists while preserving settings', () => {
    const sourceAgentDir = tempDir('pocockpit-agent-src-');
    const overlayRoot = tempDir('pocockpit-agent-overlay-');
    const projectDir = tempDir('pocockpit-agent-project-');
    mkdirSync(path.join(projectDir, '.pi'), { recursive: true });
    writeFileSync(
      path.join(sourceAgentDir, 'settings.json'),
      JSON.stringify({
        theme: 'dark',
        subagents: {
          agentOverrides: {
            reviewer: { model: 'fast/reviewer' },
            'user-test-agent': { model: 'fast/user' },
          },
        },
      }),
    );
    writeAgent(
      sourceAgentDir,
      'agents/user-test-agent.md',
      '---\nname: user-test-agent\ntools: read, bash\n---\nUser agent.\n',
    );
    writeAgent(
      path.join(projectDir, '.pi', 'agents'),
      'project-test-agent.md',
      '---\nname: project-test-agent\ntools:\n  - read\n  - grep\n---\nProject agent.\n',
    );
    writeAgent(
      path.join(projectDir, '.pi', 'agents'),
      'unrestricted-agent.md',
      '---\nname: unrestricted-agent\n---\nNo allowlist.\n',
    );
    mkdirSync(path.join(sourceAgentDir, 'skills'), { recursive: true });
    writeFileSync(path.join(sourceAgentDir, 'models.json'), '{"models":[]}\n');

    const previousAgentDir = process.env['PI_CODING_AGENT_DIR'];
    cleanups.push(() => {
      if (previousAgentDir === undefined) {
        delete process.env['PI_CODING_AGENT_DIR'];
      } else {
        process.env['PI_CODING_AGENT_DIR'] = previousAgentDir;
      }
    });

    const overlay = prepareSandboxAgentDir({
      sourceAgentDir,
      cwd: projectDir,
      overlayRoot,
      packageRoot,
    });
    cleanups.push(() => {
      overlay.dispose();
    });
    expect(process.env['PI_CODING_AGENT_DIR']).toBe(overlay.path);

    const settings = JSON.parse(readFileSync(path.join(overlay.path, 'settings.json'), 'utf8')) as {
      readonly theme: string;
      readonly subagents: {
        readonly agentOverrides: Record<
          string,
          { readonly tools?: readonly string[] | string | boolean; readonly model?: string }
        >;
      };
    };
    expect(settings.theme).toBe('dark');
    expect(settings.subagents.agentOverrides['reviewer']?.model).toBe('fast/reviewer');
    expect(settings.subagents.agentOverrides['reviewer']?.tools).toEqual(
      expect.arrayContaining(['read', 'watchdog_diff', ...SANDBOX_TOOL_NAMES]),
    );
    expect(settings.subagents.agentOverrides['worker']?.tools).toEqual(
      expect.arrayContaining(['bash', 'edit', 'contact_supervisor', ...SANDBOX_TOOL_NAMES]),
    );
    expect(settings.subagents.agentOverrides['user-test-agent']).toEqual({
      model: 'fast/user',
      tools: ['read', 'bash', ...SANDBOX_TOOL_NAMES],
    });
    expect(settings.subagents.agentOverrides['project-test-agent']?.tools).toEqual([
      'read',
      'grep',
      ...SANDBOX_TOOL_NAMES,
    ]);
    expect(settings.subagents.agentOverrides['unrestricted-agent']).toBeUndefined();
    expect(readFileSync(path.join(overlay.path, 'models.json'), 'utf8')).toContain('models');
  });

  it('keeps existing override tools with the Sandbox tools and respects inherit/false overrides', () => {
    const sourceAgentDir = tempDir('pocockpit-agent-src-');
    const overlayRoot = tempDir('pocockpit-agent-overlay-');
    const projectDir = tempDir('pocockpit-agent-project-');
    writeFileSync(
      path.join(sourceAgentDir, 'settings.json'),
      JSON.stringify({
        subagents: {
          agentOverrides: {
            worker: { tools: ['read', 'bash'] },
            scout: { tools: 'inherit' },
            reviewer: { tools: false },
          },
        },
      }),
    );
    const overlay = prepareSandboxAgentDir({
      sourceAgentDir,
      cwd: projectDir,
      overlayRoot,
      packageRoot,
    });
    cleanups.push(() => {
      overlay.dispose();
    });
    const settings = JSON.parse(readFileSync(path.join(overlay.path, 'settings.json'), 'utf8')) as {
      readonly subagents: {
        readonly agentOverrides: Record<
          string,
          { readonly tools?: readonly string[] | string | boolean }
        >;
      };
    };
    expect(settings.subagents.agentOverrides['worker']?.tools).toEqual([
      'read',
      'bash',
      ...SANDBOX_TOOL_NAMES,
    ]);
    expect(settings.subagents.agentOverrides['scout']?.tools).toBe('inherit');
    expect(settings.subagents.agentOverrides['reviewer']?.tools).toBe(false);
  });

  it('makes pi-subagents discovery and launch planning see Sandbox tools for a builtin agent', async () => {
    const sourceAgentDir = tempDir('pocockpit-agent-src-');
    const overlayRoot = tempDir('pocockpit-agent-overlay-');
    const projectDir = tempDir('pocockpit-agent-project-');
    const previousAgentDir = process.env['PI_CODING_AGENT_DIR'];
    const agentsModule = await importPiSubagentsAgents();
    cleanups.push(() => {
      agentsModule.clearAgentDiscoveryCache();
      if (previousAgentDir === undefined) {
        delete process.env['PI_CODING_AGENT_DIR'];
      } else {
        process.env['PI_CODING_AGENT_DIR'] = previousAgentDir;
      }
    });
    const overlay = prepareSandboxAgentDir({
      sourceAgentDir,
      cwd: projectDir,
      overlayRoot,
      packageRoot,
    });
    cleanups.push(() => {
      overlay.dispose();
    });
    agentsModule.clearAgentDiscoveryCache();

    const discovered = agentsModule.discoverAgents(projectDir, 'both', undefined, {
      globalNpmRoot: null,
    });
    const worker = discovered.agents.find((agent) => agent.name === 'worker');
    if (worker === undefined) {
      throw new Error('pi-subagents builtin worker agent was not discovered');
    }
    for (const name of SANDBOX_TOOL_NAMES) {
      expect(worker.tools).toContain(name);
    }

    const planModule = await import('pi-subagents/child-tool-plan');
    const plan = planModule.resolvePiLaunchToolPlan({
      tools: [...(worker.tools ?? [])],
      agentName: 'worker',
      cwd: projectDir,
      requiredExtensions: [],
    });
    expect(plan.explicitToolAllowlist).toBe(true);
    for (const name of SANDBOX_TOOL_NAMES) {
      expect(plan.effectiveToolAllowlist).toContain(name);
      expect(plan.requiredChildTools).toContain(name);
    }
  });

  it('symlinks every real agent-dir entry and keeps sessions in the real agent dir', () => {
    const sourceAgentDir = tempDir('pocockpit-agent-src-');
    const overlayRoot = tempDir('pocockpit-agent-overlay-');
    mkdirSync(path.join(sourceAgentDir, 'extensions'), { recursive: true });
    writeFileSync(path.join(sourceAgentDir, 'auth.json'), '{"key":"value"}\n');
    const previousAgentDir = process.env['PI_CODING_AGENT_DIR'];
    cleanups.push(() => {
      if (previousAgentDir === undefined) {
        delete process.env['PI_CODING_AGENT_DIR'];
      } else {
        process.env['PI_CODING_AGENT_DIR'] = previousAgentDir;
      }
    });
    const overlay = prepareSandboxAgentDir({
      sourceAgentDir,
      cwd: tempDir('pocockpit-agent-project-'),
      overlayRoot,
      packageRoot,
    });
    cleanups.push(() => {
      overlay.dispose();
    });
    expect(lstatSync(path.join(sourceAgentDir, 'sessions')).isDirectory()).toBe(true);
    expect(lstatSync(path.join(overlay.path, 'sessions')).isSymbolicLink()).toBe(true);
    expect(lstatSync(path.join(overlay.path, 'auth.json')).isSymbolicLink()).toBe(true);
    expect(lstatSync(path.join(overlay.path, 'extensions')).isSymbolicLink()).toBe(true);
    expect(readFileSync(path.join(overlay.path, 'auth.json'), 'utf8')).toContain('key');
  });

  it('merges child settings changes back into real settings on dispose without dropping concurrent edits', () => {
    const sourceAgentDir = tempDir('pocockpit-agent-src-');
    const overlayRoot = tempDir('pocockpit-agent-overlay-');
    writeFileSync(
      path.join(sourceAgentDir, 'settings.json'),
      JSON.stringify({ theme: 'dark', concurrent: 'original' }),
    );
    const previousAgentDir = process.env['PI_CODING_AGENT_DIR'];
    cleanups.push(() => {
      if (previousAgentDir === undefined) {
        delete process.env['PI_CODING_AGENT_DIR'];
      } else {
        process.env['PI_CODING_AGENT_DIR'] = previousAgentDir;
      }
    });
    const overlay = prepareSandboxAgentDir({
      sourceAgentDir,
      cwd: tempDir('pocockpit-agent-project-'),
      overlayRoot,
      packageRoot,
    });
    const overlaySettings = JSON.parse(
      readFileSync(path.join(overlay.path, 'settings.json'), 'utf8'),
    ) as Record<string, unknown>;
    writeFileSync(
      path.join(overlay.path, 'settings.json'),
      JSON.stringify({ ...overlaySettings, theme: 'light', childSetting: { enabled: true } }),
    );
    writeFileSync(
      path.join(sourceAgentDir, 'settings.json'),
      JSON.stringify({ theme: 'dark', concurrent: 'edited-during-session' }),
    );
    overlay.dispose();
    const real = JSON.parse(
      readFileSync(path.join(sourceAgentDir, 'settings.json'), 'utf8'),
    ) as Record<string, unknown>;
    expect(real).toEqual({
      theme: 'light',
      concurrent: 'edited-during-session',
      childSetting: { enabled: true },
    });
  });

  it('aborts the overlay when real agent settings are malformed instead of discarding them', () => {
    const sourceAgentDir = tempDir('pocockpit-agent-src-');
    const overlayRoot = tempDir('pocockpit-agent-overlay-');
    writeFileSync(path.join(sourceAgentDir, 'settings.json'), '{ not json');
    expect(() =>
      prepareSandboxAgentDir({
        sourceAgentDir,
        cwd: tempDir('pocockpit-agent-project-'),
        overlayRoot,
        packageRoot,
      }),
    ).toThrow();
    expect(readFileSync(path.join(sourceAgentDir, 'settings.json'), 'utf8')).toBe('{ not json');
    expect(readdirSync(overlayRoot)).toEqual([]);
  });

  it('uses the winning shadowing definition tools when a project agent overrides a builtin', () => {
    const sourceAgentDir = tempDir('pocockpit-agent-src-');
    const overlayRoot = tempDir('pocockpit-agent-overlay-');
    const projectDir = tempDir('pocockpit-agent-project-');
    writeAgent(
      path.join(projectDir, '.pi', 'agents'),
      'worker.md',
      '---\nname: worker\ntools: read, grep\n---\nProject worker.\n',
    );
    const overlay = prepareSandboxAgentDir({
      sourceAgentDir,
      cwd: projectDir,
      overlayRoot,
      packageRoot,
    });
    cleanups.push(() => {
      overlay.dispose();
    });
    const settings = JSON.parse(readFileSync(path.join(overlay.path, 'settings.json'), 'utf8')) as {
      readonly subagents: {
        readonly agentOverrides: Record<string, { readonly tools?: readonly string[] }>;
      };
    };
    expect(settings.subagents.agentOverrides['worker']?.tools).toEqual([
      'read',
      'grep',
      ...SANDBOX_TOOL_NAMES,
    ]);
  });

  it('mirrors agent dir directories by symlink and restores the environment on dispose', () => {
    const sourceAgentDir = tempDir('pocockpit-agent-src-');
    const overlayRoot = tempDir('pocockpit-agent-overlay-');
    mkdirSync(path.join(sourceAgentDir, 'extensions'), { recursive: true });
    writeFileSync(path.join(sourceAgentDir, 'auth.json'), '{"key":"value"}\n');
    const previousAgentDir = process.env['PI_CODING_AGENT_DIR'];
    cleanups.push(() => {
      if (previousAgentDir === undefined) {
        delete process.env['PI_CODING_AGENT_DIR'];
      } else {
        process.env['PI_CODING_AGENT_DIR'] = previousAgentDir;
      }
    });
    const overlay = prepareSandboxAgentDir({
      sourceAgentDir,
      cwd: tempDir('pocockpit-agent-project-'),
      overlayRoot,
      packageRoot,
    });
    expect(lstatSync(path.join(overlay.path, 'auth.json')).isSymbolicLink()).toBe(true);
    const overlayPath = overlay.path;
    overlay.dispose();
    expect(process.env['PI_CODING_AGENT_DIR']).toBe(previousAgentDir);
    expect(() => readFileSync(path.join(overlayPath, 'settings.json'), 'utf8')).toThrow();
  });

  it('writes the bundled project-tldr agent into a real overlay agents dir and symlinks user agents', () => {
    const sourceAgentDir = tempDir('pocockpit-agent-src-');
    const overlayRoot = tempDir('pocockpit-agent-overlay-');
    const projectDir = tempDir('pocockpit-agent-project-');
    const userAgentSource =
      '---\nname: user-listing-agent\ndescription: Lists things\ntools: read\n---\nUser agent.\n';
    const shadowedSource = '---\nname: project-tldr\ntools: read\n---\nUser copy.\n';
    writeAgent(sourceAgentDir, 'agents/user-listing-agent.md', userAgentSource);
    writeAgent(sourceAgentDir, 'agents/project-tldr.md', shadowedSource);
    const previousAgentDir = process.env['PI_CODING_AGENT_DIR'];
    cleanups.push(() => {
      if (previousAgentDir === undefined) {
        delete process.env['PI_CODING_AGENT_DIR'];
      } else {
        process.env['PI_CODING_AGENT_DIR'] = previousAgentDir;
      }
    });

    const overlay = prepareSandboxAgentDir({
      sourceAgentDir,
      cwd: projectDir,
      overlayRoot,
      packageRoot,
    });
    cleanups.push(() => {
      overlay.dispose();
    });

    const overlayAgents = path.join(overlay.path, 'agents');
    expect(lstatSync(overlayAgents).isDirectory()).toBe(true);
    expect(lstatSync(overlayAgents).isSymbolicLink()).toBe(false);
    expect(lstatSync(path.join(overlayAgents, 'user-listing-agent.md')).isSymbolicLink()).toBe(
      true,
    );
    expect(readFileSync(path.join(overlayAgents, 'user-listing-agent.md'), 'utf8')).toBe(
      userAgentSource,
    );
    expect(readFileSync(path.join(overlayAgents, 'project-tldr.md'), 'utf8')).toBe(
      PROJECT_TLDR_AGENT_MARKDOWN,
    );
    expect(readFileSync(path.join(sourceAgentDir, 'agents/project-tldr.md'), 'utf8')).toBe(
      shadowedSource,
    );
    const settings = JSON.parse(readFileSync(path.join(overlay.path, 'settings.json'), 'utf8')) as {
      readonly subagents: {
        readonly agentOverrides: Record<string, { readonly tools?: readonly string[] }>;
      };
    };
    expect(settings.subagents.agentOverrides['project-tldr']?.tools).toEqual([
      'read',
      'grep',
      'find',
      'ls',
      'bash',
      ...SANDBOX_TOOL_NAMES,
    ]);
  });

  it('creates the overlay agents dir without creating a real user agents dir', () => {
    const sourceAgentDir = tempDir('pocockpit-agent-src-');
    const overlayRoot = tempDir('pocockpit-agent-overlay-');
    const previousAgentDir = process.env['PI_CODING_AGENT_DIR'];
    cleanups.push(() => {
      if (previousAgentDir === undefined) {
        delete process.env['PI_CODING_AGENT_DIR'];
      } else {
        process.env['PI_CODING_AGENT_DIR'] = previousAgentDir;
      }
    });

    const overlay = prepareSandboxAgentDir({
      sourceAgentDir,
      cwd: tempDir('pocockpit-agent-project-'),
      overlayRoot,
      packageRoot,
    });
    cleanups.push(() => {
      overlay.dispose();
    });

    expect(lstatSync(path.join(overlay.path, 'agents')).isDirectory()).toBe(true);
    expect(readFileSync(path.join(overlay.path, 'agents/project-tldr.md'), 'utf8')).toBe(
      PROJECT_TLDR_AGENT_MARKDOWN,
    );
    expect(() => readdirSync(path.join(sourceAgentDir, 'agents'))).toThrow();
  });

  it('discovers the bundled project-tldr agent with overridden Sandbox tools through the overlay', async () => {
    const sourceAgentDir = tempDir('pocockpit-agent-src-');
    const overlayRoot = tempDir('pocockpit-agent-overlay-');
    const projectDir = tempDir('pocockpit-agent-project-');
    writeAgent(
      sourceAgentDir,
      'agents/user-listing-agent.md',
      '---\nname: user-listing-agent\ndescription: Lists things\ntools: read\n---\nUser agent.\n',
    );
    const previousAgentDir = process.env['PI_CODING_AGENT_DIR'];
    cleanups.push(() => {
      if (previousAgentDir === undefined) {
        delete process.env['PI_CODING_AGENT_DIR'];
      } else {
        process.env['PI_CODING_AGENT_DIR'] = previousAgentDir;
      }
    });

    const overlay = prepareSandboxAgentDir({
      sourceAgentDir,
      cwd: projectDir,
      overlayRoot,
      packageRoot,
    });
    cleanups.push(() => {
      overlay.dispose();
    });

    const agentsModule = await importPiSubagentsAgents();
    try {
      agentsModule.clearAgentDiscoveryCache();
      const discovered = agentsModule.discoverAgents(projectDir, 'user');
      const projectTldr = discovered.agents.find((agent) => agent.name === 'project-tldr');
      expect(projectTldr).toBeDefined();
      expect(projectTldr?.description).toContain('what a Pocockpit Project is');
      expect(projectTldr?.tools).toEqual(
        expect.arrayContaining(['read', 'grep', 'find', 'ls', 'bash', ...SANDBOX_TOOL_NAMES]),
      );
      expect(projectTldr?.tools).not.toContain('edit');
      expect(projectTldr?.tools).not.toContain('write');
      expect(projectTldr?.systemPromptMode).toBe('replace');
      expect(projectTldr?.thinking).toBe('low');
      expect(projectTldr?.inheritProjectContext).toBe(false);
      expect(projectTldr?.inheritSkills).toBe(false);
      expect(projectTldr?.systemPrompt).toContain('Never mention issues, pull requests');
      expect(discovered.agents.some((agent) => agent.name === 'user-listing-agent')).toBe(true);
    } finally {
      agentsModule.clearAgentDiscoveryCache();
    }
  });
});
