import type { ExtensionAPI, ToolDefinition } from '@earendil-works/pi-coding-agent';

export interface FakeExtensionApi {
  readonly registered: ToolDefinition[];
  readonly appended: { readonly customType: string; readonly data: unknown }[];
  readonly sentMessages: { readonly message: unknown; readonly options: unknown }[];
  readonly handlers: ReadonlyMap<string, readonly ((event: unknown, ctx: unknown) => unknown)[]>;
  startHandler: ((event: unknown, ctx: unknown) => unknown) | undefined;
  beforeAgentStartHandler: ((event: unknown, ctx: unknown) => unknown) | undefined;
  agentBeforeSettleHandler: ((event: unknown, ctx: unknown) => unknown) | undefined;
  agentSettledHandler: ((event: unknown, ctx: unknown) => unknown) | undefined;
  shutdownHandler: ((event: unknown, ctx: unknown) => unknown) | undefined;
  readonly api: ExtensionAPI;
}

export function createFakeExtensionApi(): FakeExtensionApi {
  const registered: ToolDefinition[] = [];
  const appended: { readonly customType: string; readonly data: unknown }[] = [];
  const sentMessages: { readonly message: unknown; readonly options: unknown }[] = [];
  const handlers = new Map<string, ((event: unknown, ctx: unknown) => unknown)[]>();
  const fake: FakeExtensionApi = {
    registered,
    appended,
    sentMessages,
    handlers,
    startHandler: undefined,
    beforeAgentStartHandler: undefined,
    agentBeforeSettleHandler: undefined,
    agentSettledHandler: undefined,
    shutdownHandler: undefined,
    api: {
      registerTool: (tool: ToolDefinition) => {
        registered.push(tool);
      },
      appendEntry: (customType: string, data?: unknown) => {
        appended.push({ customType, data });
      },
      sendMessage: (message: unknown, options?: unknown) => {
        sentMessages.push({ message, options });
      },
      on: (event: string, handler: (event: unknown, ctx: unknown) => unknown) => {
        const list = handlers.get(event) ?? [];
        list.push(handler);
        handlers.set(event, list);
        if (event === 'session_start') {
          fake.startHandler = handler;
        }
        if (event === 'before_agent_start') {
          fake.beforeAgentStartHandler = handler;
        }
        if (event === 'agent_before_settle') {
          fake.agentBeforeSettleHandler = handler;
        }
        if (event === 'agent_settled') {
          fake.agentSettledHandler = handler;
        }
        if (event === 'session_shutdown') {
          fake.shutdownHandler = handler;
        }
        return () => undefined;
      },
    } as unknown as ExtensionAPI,
  };
  return fake;
}
