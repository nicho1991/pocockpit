import type { ExtensionToolContext } from '@earendil-works/pi-coding-agent';
import { describe, expect, it } from 'vitest';

import {
  ARTIFACT_HARNESS_NOTE,
  PRESENT_ARTIFACT_TOOL_NAME,
  createArtifactExtension,
  createPresentArtifactTool,
} from '../src/main/artifact-extension';
import type { Artifact } from '../src/shared/artifact';
import { ARTIFACT_CUSTOM_ENTRY_TYPE } from '../src/shared/artifact-session';
import { createFakeExtensionApi } from './fake-extension-api';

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

  it('uses present_artifact as the tool name and exposes a prompt snippet', () => {
    const tool = createPresentArtifactTool(PROJECT_ROOT, () => undefined);

    expect(PRESENT_ARTIFACT_TOOL_NAME).toBe('present_artifact');
    expect(tool.name).toBe(PRESENT_ARTIFACT_TOOL_NAME);
    expect(tool.executionMode).toBe('sequential');
    expect(tool.promptSnippet?.trim().length).toBeGreaterThan(0);
    expect(tool.description.trim().length).toBeGreaterThan(0);
  });
});

function artifactCustomEntry(artifact: Artifact): unknown {
  return { type: 'custom', customType: ARTIFACT_CUSTOM_ENTRY_TYPE, data: artifact };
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
          getBranch: () => [
            { type: 'message', message: { role: 'user', content: 'hello' } },
            { type: 'custom', customType: 'pocockpit.other-state', data: { count: 1 } },
            artifactCustomEntry(PROJECT_LINK),
            artifactCustomEntry(PROJECT_IMAGE),
            { type: 'custom', customType: ARTIFACT_CUSTOM_ENTRY_TYPE, data: { kind: 'video' } },
            artifactCustomEntry(updated),
          ],
        },
      },
    );

    expect(published).toEqual([PROJECT_IMAGE, updated]);
    expect(fake.appended).toEqual([]);
  });

  it('ignores Artifact entries on abandoned branches', async () => {
    const fake = createFakeExtensionApi();
    const published: Artifact[] = [];
    await createArtifactExtension(PROJECT_ROOT, (artifact) => {
      published.push(artifact);
    })(fake.api);
    const abandoned: Artifact = {
      kind: 'file',
      title: 'Abandoned branch report',
      ref: '/home/sandbox/workspace/alpha/reports/abandoned.csv',
    };

    fake.startHandler?.(
      { type: 'session_start', reason: 'resume' },
      {
        sessionManager: {
          getBranch: () => [artifactCustomEntry(PROJECT_IMAGE)],
          getEntries: () => [artifactCustomEntry(abandoned), artifactCustomEntry(PROJECT_IMAGE)],
        },
      },
    );

    expect(published).toEqual([PROJECT_IMAGE]);
  });

  it('ships a non-empty harness note that names the tool', () => {
    expect(ARTIFACT_HARNESS_NOTE).toContain(PRESENT_ARTIFACT_TOOL_NAME);
  });
});
