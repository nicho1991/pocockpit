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
import { upsertArtifact } from '../src/shared/artifact';
import type { Artifact } from '../src/shared/artifact';
import {
  ARTIFACT_CUSTOM_ENTRY_TYPE,
  createArtifactCustomEntry,
} from '../src/shared/artifact-session';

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

interface FakeExtensionApi {
  readonly registered: ToolDefinition[];
  readonly appended: { readonly customType: string; readonly data: unknown }[];
  startHandler: ((event: unknown, ctx: unknown) => unknown) | undefined;
  api: ExtensionAPI;
}

function createFakeExtensionApi(): FakeExtensionApi {
  const registered: ToolDefinition[] = [];
  const appended: { readonly customType: string; readonly data: unknown }[] = [];
  const fake: FakeExtensionApi = {
    registered,
    appended,
    startHandler: undefined,
    api: {
      registerTool: (tool: ToolDefinition) => {
        registered.push(tool);
      },
      appendEntry: (customType: string, data?: unknown) => {
        appended.push({ customType, data });
      },
      on: (event: string, handler: (event: unknown, ctx: unknown) => unknown) => {
        if (event === 'session_start') {
          fake.startHandler = handler;
        }
        return () => undefined;
      },
    } as unknown as ExtensionAPI,
  };
  return fake;
}

const PROJECT_LINK: Artifact = {
  kind: 'link',
  title: 'Checkout flow prototype',
  ref: 'http://localhost:5173/checkout',
  description: 'Local prototype',
};

const PROJECT_IMAGE: Artifact = {
  kind: 'image',
  title: 'Hero screenshot',
  ref: '/home/sandbox/workspace/alpha/shots/hero.png',
};

describe('Artifact pi extension', () => {
  it('registers present_artifact on the extension API', async () => {
    const fake = createFakeExtensionApi();

    await createArtifactExtension(PROJECT_ROOT, () => undefined)(fake.api);

    expect(fake.registered).toHaveLength(1);
    expect(fake.registered[0]?.name).toBe('present_artifact');
  });

  it('appends a session custom entry when present_artifact publishes', async () => {
    const fake = createFakeExtensionApi();
    const published: Artifact[] = [];
    await createArtifactExtension(PROJECT_ROOT, (artifact) => {
      published.push(artifact);
    })(fake.api);
    const tool = fake.registered[0];
    if (tool === undefined) {
      throw new Error('present_artifact tool was not registered');
    }

    await tool.execute(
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

    expect(published).toEqual([PROJECT_LINK]);
    expect(fake.appended).toEqual([{ customType: ARTIFACT_CUSTOM_ENTRY_TYPE, data: PROJECT_LINK }]);
  });

  it('replays persisted custom entries on session_start, ignoring unknown ones', async () => {
    const fake = createFakeExtensionApi();
    const published: Artifact[] = [];
    await createArtifactExtension(PROJECT_ROOT, (artifact) => {
      published.push(artifact);
    })(fake.api);
    const updated: Artifact = {
      kind: 'link',
      title: 'Checkout flow prototype v2',
      ref: 'http://localhost:5173/checkout',
    };

    fake.startHandler?.(
      { type: 'session_start', reason: 'resume' },
      {
        sessionManager: {
          getEntries: () => [
            { type: 'message', message: { role: 'user', content: 'hello' } },
            { type: 'custom', customType: 'pocockpit.other-state', data: { count: 1 } },
            createArtifactCustomEntry(PROJECT_LINK),
            createArtifactCustomEntry(PROJECT_IMAGE),
            { type: 'custom', customType: ARTIFACT_CUSTOM_ENTRY_TYPE, data: { kind: 'video' } },
            createArtifactCustomEntry(updated),
          ],
        },
      },
    );

    expect(published.reduce<readonly Artifact[]>(upsertArtifact, [])).toEqual([
      updated,
      PROJECT_IMAGE,
    ]);
    expect(fake.appended).toEqual([]);
  });

  it('ships a harness note that names pocockpit and present_artifact', () => {
    expect(ARTIFACT_HARNESS_NOTE).toContain('pocockpit');
    expect(ARTIFACT_HARNESS_NOTE).toContain('present_artifact');
    expect(ARTIFACT_HARNESS_NOTE).toContain('Artifacts tab');
  });
});
