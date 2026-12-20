export type ShutdownHook = () => void | Promise<void>;

export interface ShutdownCoordinator {
  register(hook: ShutdownHook): () => void;
  run(): Promise<void>;
}

function logShutdownError(error: unknown): void {
  console.error('Pocockpit shutdown hook failed', error);
}

async function runHooks(hooks: readonly ShutdownHook[], logError: (error: unknown) => void) {
  for (const hook of hooks) {
    try {
      await hook();
    } catch (error) {
      logError(error);
    }
  }
}

export function createShutdownCoordinator(
  logError: (error: unknown) => void = logShutdownError,
): ShutdownCoordinator {
  const hooks = new Set<ShutdownHook>();
  let running: Promise<void> | null = null;

  return {
    register(hook) {
      if (running !== null) {
        void runHooks([hook], logError);
        return () => undefined;
      }
      hooks.add(hook);
      return () => {
        hooks.delete(hook);
      };
    },
    run() {
      if (running === null) {
        const pending = [...hooks];
        hooks.clear();
        running = runHooks(pending, logError);
      }
      return running;
    },
  };
}

const defaultCoordinator = createShutdownCoordinator();

const SHUTDOWN_TIMEOUT_MS = 5000;

export function registerShutdownHook(hook: ShutdownHook): () => void {
  return defaultCoordinator.register(hook);
}

export function runShutdownHooks(): Promise<void> {
  return defaultCoordinator.run();
}

// A hung hook (e.g. a stuck runtime.dispose()) must not keep the window from closing.
export async function runShutdownHooksBounded(
  timeoutMs: number = SHUTDOWN_TIMEOUT_MS,
  logTimeout: (message: string) => void = (message) => {
    console.error(message);
  },
): Promise<void> {
  let resolveTimeout: () => void = () => undefined;
  const timeout = new Promise<void>((resolve) => {
    resolveTimeout = resolve;
  });
  const timer = setTimeout(() => {
    logTimeout(`Pocockpit shutdown timed out after ${String(timeoutMs)} ms; quitting anyway`);
    resolveTimeout();
  }, timeoutMs);
  try {
    await Promise.race([runShutdownHooks(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
