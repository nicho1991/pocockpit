import type {
  ExtensionAPI,
  ExtensionToolContext,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import { describe, expect, it } from 'vitest';

import {
  ARTIFACT_HARNESS_NOTE,
  PRESENT_ARTIFACT_TOOL_NAME,
  createArtifactExtension,
  createPresentArtifactTool,
} from '../src/main/artifact-extension';
import type { Artifact } from '../src/shared/artifact';

const PROJECT_ROOT = '/home/sandbox/workspace/alpha';
const toolContext = {} as unknown as ExtensionToolContext;

function resultText(result: {
  readonly content: readonly { readonly type: string; readonly text?: string }[];
}): string {
  return result.content.map((entry) => (typeof entry.text === 'string' ? entry.text : '')).join('');
}

describe('present_artifact tool', () => {
  it('publishes a validated link and returns a clear result', async () => {
    const published: Artifact[] = [];
    const tool = createPresentArtifactTool(PROJECT_ROOT, (artifact) => {
      published.push(artifact);
    });

    const result = await tool.execute(
      'call-1',
      {
        kind: 'link',
        title: 'Checkout flow prototype',
        ref: 'http://localhost:5173/checkout',
        description: 'Local prototype',
      },
      undefined,
      undefined,
      toolContext,
    );

    expect(published).toEqual([
      {
        kind: 'link',
        title: 'Checkout flow prototype',
        ref: 'http://localhost:5173/checkout',
        description: 'Local prototype',
      },
    ]);
    expect(result.isError).toBeUndefined();
    expect(resultText(result)).toContain('Checkout flow prototype');
    expect(resultText(result)).toContain('http://localhost:5173/checkout');
  });

  it('resolves a relative file reference against the Project root before publishing', async () => {
    const published: Artifact[] = [];
    const tool = createPresentArtifactTool(PROJECT_ROOT, (artifact) => {
      published.push(artifact);
    });

    const result = await tool.execute(
      'call-2',
      { kind: 'image', title: 'Hero screenshot', ref: 'shots/hero.png' },
      undefined,
      undefined,
      toolContext,
    );

    expect(result.isError).toBeUndefined();
    expect(published).toEqual([
      {
        kind: 'image',
        title: 'Hero screenshot',
        ref: '/home/sandbox/workspace/alpha/shots/hero.png',
      },
    ]);
  });

  it('rejects an unknown kind or malformed reference without publishing', async () => {
    const published: Artifact[] = [];
    const tool = createPresentArtifactTool(PROJECT_ROOT, (artifact) => {
      published.push(artifact);
    });

    const unknown = await tool.execute(
      'call-3',
      { kind: 'video', title: 'Clip', ref: 'clip.mp4' } as unknown as {
        readonly kind: 'link';
        readonly title: string;
        readonly ref: string;
      },
      undefined,
      undefined,
      toolContext,
    );
    const malformed = await tool.execute(
      'call-4',
      { kind: 'link', title: 'Broken', ref: '/tmp/prototype.html' },
      undefined,
      undefined,
      toolContext,
    );

    expect(published).toEqual([]);
    expect(unknown.isError).toBe(true);
    expect(resultText(unknown)).toContain('Unsupported artifact kind "video"');
    expect(malformed.isError).toBe(true);
    expect(resultText(malformed)).toContain('http(s) URL');
  });

  it('uses present_artifact as the tool name and explains the contract in its description', () => {
    const tool = createPresentArtifactTool(PROJECT_ROOT, () => undefined);

    expect(PRESENT_ARTIFACT_TOOL_NAME).toBe('present_artifact');
    expect(tool.name).toBe(PRESENT_ARTIFACT_TOOL_NAME);
    expect(tool.executionMode).toBe('sequential');
    expect(tool.description).toContain('present_artifact');
    expect(tool.description).toContain('Artifacts tab');
    expect(tool.description).toContain('link');
    expect(tool.description).toContain('image');
    expect(tool.description).toContain('file');
  });
});

describe('Artifact pi extension', () => {
  it('registers present_artifact on the extension API', async () => {
    const registered: ToolDefinition[] = [];
    const pi = {
      registerTool: (tool: ToolDefinition) => {
        registered.push(tool);
      },
    } as unknown as ExtensionAPI;

    await createArtifactExtension(PROJECT_ROOT, () => undefined)(pi);

    expect(registered).toHaveLength(1);
    expect(registered[0]?.name).toBe('present_artifact');
  });

  it('ships a harness note that names pocockpit and present_artifact', () => {
    expect(ARTIFACT_HARNESS_NOTE).toContain('pocockpit');
    expect(ARTIFACT_HARNESS_NOTE).toContain('present_artifact');
    expect(ARTIFACT_HARNESS_NOTE).toContain('Artifacts tab');
  });
});
