import { existsSync } from 'node:fs';

export const SANDBOX_CHILD_EXTENSION_ID = 'pocockpit-sandbox';

export interface SandboxChildExtensionRegistration {
  dispose(): void;
}

export async function registerSandboxChildExtension(
  sessionId: string,
  extensionPath: string | undefined,
): Promise<SandboxChildExtensionRegistration | null> {
  if (extensionPath === undefined || sessionId.length === 0 || !existsSync(extensionPath)) {
    return null;
  }
  try {
    const module = await import('pi-subagents/required-child-extensions');
    return module.registerRequiredChildExtensions({
      sessionId,
      extensions: [{ id: SANDBOX_CHILD_EXTENSION_ID, path: extensionPath }],
    });
  } catch (error) {
    console.error('[pocockpit] failed to register the sandbox child extension:', error);
    return null;
  }
}
