import type {
  AgentToolResult,
  ExtensionAPI,
  ExtensionFactory,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { Static, TLiteral } from 'typebox';

import { ARTIFACT_KINDS, buildArtifact } from '../shared/artifact';
import type { Artifact, ArtifactKind } from '../shared/artifact';
import {
  ARTIFACT_CUSTOM_ENTRY_TYPE,
  readArtifactCustomEntriesInReplayOrder,
} from '../shared/artifact-session';

export const PRESENT_ARTIFACT_TOOL_NAME = 'present_artifact';

export const ARTIFACT_HARNESS_NOTE =
  "You are running inside pocockpit. When you generate something for the user to look at — a prototype URL, an image, or a report or other file — publish it with the present_artifact tool so it appears in the Session's Artifacts tab, instead of only pasting a link or path into your reply.";

const ARTIFACT_KIND_SCHEMAS = ARTIFACT_KINDS.map((kind) => Type.Literal(kind)) as [
  TLiteral<ArtifactKind>,
  ...TLiteral<ArtifactKind>[],
];

const PRESENT_ARTIFACT_PARAMETERS = Type.Object({
  kind: Type.Union(ARTIFACT_KIND_SCHEMAS, {
    description: '"link" for an http(s) URL, "image" or "file" for a filesystem path',
  }),
  title: Type.String({ description: 'Short human-readable label shown on the card' }),
  ref: Type.String({
    description:
      'http(s) URL for links, or a path absolute or relative to the Project root for images and files',
  }),
  description: Type.Optional(
    Type.String({ description: 'Optional secondary explanation shown on the card' }),
  ),
});

type PresentArtifactParams = Static<typeof PRESENT_ARTIFACT_PARAMETERS>;

export interface PresentArtifactDetails {
  readonly ok: boolean;
  readonly artifact?: Artifact;
  readonly error?: string;
}

export function createPresentArtifactTool(
  projectRoot: string,
  publish: (artifact: Artifact) => void,
): ToolDefinition<typeof PRESENT_ARTIFACT_PARAMETERS, PresentArtifactDetails> {
  return {
    name: PRESENT_ARTIFACT_TOOL_NAME,
    label: 'Present Artifact',
    description:
      'Publish a link, image, or file into the Artifacts tab of this Session so the user can open it with one click. Call present_artifact with kind "link" and an http(s) URL as ref, or kind "image" or "file" with a filesystem path (absolute, or relative to the Project root) as ref. Publishing an existing ref updates that card.',
    promptSnippet: 'Publish a link, image, or file to the Session Artifacts tab',
    executionMode: 'sequential',
    parameters: PRESENT_ARTIFACT_PARAMETERS,
    execute(
      _toolCallId,
      params: PresentArtifactParams,
    ): Promise<AgentToolResult<PresentArtifactDetails>> {
      const built = buildArtifact(params, projectRoot);
      if (!built.ok) {
        return Promise.resolve({
          content: [{ type: 'text', text: `Could not publish the artifact: ${built.error}` }],
          details: { ok: false, error: built.error },
          isError: true,
        });
      }
      publish(built.artifact);
      return Promise.resolve({
        content: [
          {
            type: 'text',
            text: `Published ${built.artifact.kind} "${built.artifact.title}" to the Artifacts tab: ${built.artifact.ref}`,
          },
        ],
        details: { ok: true, artifact: built.artifact },
      });
    },
  };
}

export function createArtifactExtension(
  projectRoot: string,
  publish: (artifact: Artifact) => void,
): ExtensionFactory {
  return function artifactExtension(pi: ExtensionAPI): void {
    pi.registerTool(
      createPresentArtifactTool(projectRoot, (artifact) => {
        pi.appendEntry(ARTIFACT_CUSTOM_ENTRY_TYPE, artifact);
        publish(artifact);
      }),
    );
    pi.on('session_start', (_event, ctx) => {
      for (const artifact of readArtifactCustomEntriesInReplayOrder(
        ctx.sessionManager.getBranch(),
      )) {
        publish(artifact);
      }
    });
  };
}
