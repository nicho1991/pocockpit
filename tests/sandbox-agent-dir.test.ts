import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { prepareSandboxAgentDir } from '../src/main/sandbox-agent-dir';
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
  readonly tools?: readonly string[];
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
    expect(readFileSync(path.join(overlay.path, 'auth.json'), 'utf8')).toContain('key');
    const overlayPath = overlay.path;
    overlay.dispose();
    expect(process.env['PI_CODING_AGENT_DIR']).toBe(previousAgentDir);
    expect(() => readFileSync(path.join(overlayPath, 'settings.json'), 'utf8')).toThrow();
  });
});
