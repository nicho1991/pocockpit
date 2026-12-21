import type { ExtensionAPI, ToolDefinition } from '@earendil-works/pi-coding-agent';

export interface FakeExtensionApi {
  readonly registered: ToolDefinition[];
  readonly appended: { readonly customType: string; readonly data: unknown }[];
  startHandler: ((event: unknown, ctx: unknown) => unknown) | undefined;
  readonly api: ExtensionAPI;
}

export function createFakeExtensionApi(): FakeExtensionApi {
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
