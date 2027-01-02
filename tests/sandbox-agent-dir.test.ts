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
import { afterEach, describe, expect, it, vi } from 'vitest';

import { prepareSandboxAgentDir } from '../src/main/sandbox-agent-dir';
import { PROJECT_TLDR_AGENT_MARKDOWN } from '../src/main/project-tldr-agent';
import { SANDBOX_TOOL_NAMES } from '../src/shared/sandbox-agent';

const cleanups: (() => void)[] = [];
const packageRoot = path.resolve('node_modules/pi-subagents');

function withSandboxTools(base: readonly string[]): string[] {
  return [...new Set([...base, ...SANDBOX_TOOL_NAMES])];
}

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
  it('leaves explicit tool allowlists without Sandbox tools unchanged while preserving settings', () => {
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
      sourceAgentDir,
      'agents/sandbox-user-agent.md',
      '---\nname: sandbox-user-agent\ntools: read, sandbox_status\n---\nSandbox user agent.\n',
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
    expect(overlay.selfCheckIssues).toEqual([]);
    expect(settings.theme).toBe('dark');
    expect(settings.subagents.agentOverrides['reviewer']).toEqual({ model: 'fast/reviewer' });
    expect(settings.subagents.agentOverrides['worker']).toBeUndefined();
    expect(settings.subagents.agentOverrides['user-test-agent']).toEqual({ model: 'fast/user' });
    expect(settings.subagents.agentOverrides['project-test-agent']).toBeUndefined();
    expect(settings.subagents.agentOverrides['unrestricted-agent']).toBeUndefined();
    expect(settings.subagents.agentOverrides['sandbox-user-agent']?.tools).toEqual(
      withSandboxTools(['read', 'sandbox_status']),
    );
    expect(readFileSync(path.join(overlay.path, 'models.json'), 'utf8')).toContain('models');
  });

  it('only expands existing override tools that opt into Sandbox tools and respects inherit/false overrides', () => {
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
            oracle: { tools: ['read', 'sandbox_status'] },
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
    expect(settings.subagents.agentOverrides['worker']?.tools).toEqual(['read', 'bash']);
    expect(settings.subagents.agentOverrides['scout']?.tools).toBe('inherit');
    expect(settings.subagents.agentOverrides['reviewer']?.tools).toBe(false);
    expect(settings.subagents.agentOverrides['oracle']?.tools).toEqual(
      withSandboxTools(['read', 'sandbox_status']),
    );
  });

  it('keeps Sandbox tools out of builtin and read-only agent allowlists so detached children never require them', async () => {
    const sourceAgentDir = tempDir('pocockpit-agent-src-');
    const overlayRoot = tempDir('pocockpit-agent-overlay-');
    const projectDir = tempDir('pocockpit-agent-project-');
    writeAgent(
      sourceAgentDir,
      'agents/spec-reviewer.md',
      '---\nname: spec-reviewer\ndescription: Spec reviewer\ntools: read, grep, find, ls, bash\n---\nSpec reviewer.\n',
    );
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
    expect(overlay.selfCheckIssues).toEqual([]);
    agentsModule.clearAgentDiscoveryCache();

    const discovered = agentsModule.discoverAgents(projectDir, 'user', undefined, {
      globalNpmRoot: null,
    });
    const planModule = await import('pi-subagents/child-tool-plan');
    for (const name of ['worker', 'reviewer', 'scout', 'spec-reviewer']) {
      const agent = discovered.agents.find((candidate) => candidate.name === name);
      if (agent?.tools === undefined) {
        throw new Error(
          `pi-subagents agent '${name}' was not discovered with an explicit allowlist`,
        );
      }
      expect(agent.tools).not.toEqual(expect.arrayContaining([...SANDBOX_TOOL_NAMES]));
      const plan = planModule.resolvePiLaunchToolPlan({
        tools: [...agent.tools],
        agentName: name,
        cwd: projectDir,
        requiredExtensions: [],
      });
      expect(plan.explicitToolAllowlist).toBe(true);
      for (const tool of SANDBOX_TOOL_NAMES) {
        expect(plan.effectiveToolAllowlist).not.toContain(tool);
        expect(plan.requiredChildTools).not.toContain(tool);
      }
    }
  });

  it('expands an agent that explicitly opts into one Sandbox tool into the full Sandbox toolset for launch planning', async () => {
    const sourceAgentDir = tempDir('pocockpit-agent-src-');
    const overlayRoot = tempDir('pocockpit-agent-overlay-');
    const projectDir = tempDir('pocockpit-agent-project-');
    writeAgent(
      sourceAgentDir,
      'agents/opted-in-agent.md',
      '---\nname: opted-in-agent\ndescription: Opted-in agent\ntools: read, grep, sandbox_status\n---\nOpted-in agent.\n',
    );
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
    expect(overlay.selfCheckIssues).toEqual([]);
    agentsModule.clearAgentDiscoveryCache();

    const discovered = agentsModule.discoverAgents(projectDir, 'user', undefined, {
      globalNpmRoot: null,
    });
    const agent = discovered.agents.find((candidate) => candidate.name === 'opted-in-agent');
    if (agent?.tools === undefined) {
      throw new Error('opted-in-agent was not discovered with an explicit allowlist');
    }
    expect(agent.tools).toEqual(withSandboxTools(['read', 'grep', 'sandbox_status']));
    expect(agent.tools).not.toContain('edit');
    const planModule = await import('pi-subagents/child-tool-plan');
    const plan = planModule.resolvePiLaunchToolPlan({
      tools: [...agent.tools],
      agentName: 'opted-in-agent',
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
      '---\nname: worker\ntools: read, grep, sandbox_status\n---\nProject worker.\n',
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
    expect(settings.subagents.agentOverrides['worker']?.tools).toEqual(
      withSandboxTools(['read', 'grep', 'sandbox_status']),
    );
  });

  it('keeps a read-only shadowing definition without Sandbox opt-in out of the overrides', () => {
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
    expect(settings.subagents.agentOverrides['worker']).toBeUndefined();
  });

  it('reports actionable self-check issues for risky Sandbox tool allowlists without blocking the overlay', () => {
    const sourceAgentDir = tempDir('pocockpit-agent-src-');
    const overlayRoot = tempDir('pocockpit-agent-overlay-');
    const projectDir = tempDir('pocockpit-agent-project-');
    writeFileSync(
      path.join(sourceAgentDir, 'settings.json'),
      JSON.stringify({
        subagents: {
          agentOverrides: {
            ghost: { tools: ['read', 'sandbox_status'] },
            typo: { tools: ['read', 'sandbox_typo'] },
            duplicate: { tools: ['read', 'read', 'sandbox_status', ...SANDBOX_TOOL_NAMES] },
          },
        },
      }),
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    cleanups.push(() => {
      warn.mockRestore();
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
    expect(overlay.selfCheckIssues).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Agent 'ghost' lists only part of the Sandbox toolset"),
        expect.stringContaining("Agent 'typo' lists unknown Sandbox tool 'sandbox_typo'"),
        expect.stringContaining("Agent 'duplicate' lists duplicate tool 'read'"),
      ]),
    );
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('[pocockpit] Sandbox subagent self-check:'),
    );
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
    expect(settings.subagents.agentOverrides['project-tldr']).toBeUndefined();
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

  it('discovers the bundled project-tldr agent with its read-only allowlist unchanged through the overlay', async () => {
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
      expect(projectTldr?.tools).toEqual(['read', 'grep', 'find', 'ls', 'bash']);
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
