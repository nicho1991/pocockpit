import { afterEach, describe, expect, it, vi } from 'vitest';

import { createShutdownCoordinator } from '../src/main/shutdown';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createShutdownCoordinator', () => {
  it('runs registered hooks once in registration order and awaits async hooks', async () => {
    const calls: string[] = [];
    const coordinator = createShutdownCoordinator(() => undefined);
    coordinator.register(() => {
      calls.push('sync');
    });
    coordinator.register(async () => {
      await Promise.resolve();
      calls.push('async');
    });

    await coordinator.run();
    expect(calls).toEqual(['sync', 'async']);

    const repeated = coordinator.run();
    await repeated;
    expect(coordinator.run()).toBe(repeated);
    expect(calls).toEqual(['sync', 'async']);
  });

  it('skips a hook whose unregister function was called', async () => {
    const calls: string[] = [];
    const coordinator = createShutdownCoordinator(() => undefined);
    const unregister = coordinator.register(() => {
      calls.push('removed');
    });
    coordinator.register(() => {
      calls.push('kept');
    });

    unregister();
    await coordinator.run();

    expect(calls).toEqual(['kept']);
  });

  it('logs a failing hook and continues with the remaining hooks', async () => {
    const calls: string[] = [];
    const errors: unknown[] = [];
    const coordinator = createShutdownCoordinator((error) => {
      errors.push(error);
    });
    const failure = new Error('hook failed');
    coordinator.register(() => {
      throw failure;
    });
    coordinator.register(async () => {
      await Promise.resolve();
      throw new Error('async hook failed');
    });
    coordinator.register(() => {
      calls.push('last');
    });

    await coordinator.run();

    expect(calls).toEqual(['last']);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toBe(failure);
  });

  it('runs a hook registered after shutdown immediately and returns a no-op unregister', async () => {
    const calls: string[] = [];
    const coordinator = createShutdownCoordinator(() => undefined);

    await coordinator.run();
    const unregister = coordinator.register(() => {
      calls.push('late');
    });
    await Promise.resolve();

    expect(calls).toEqual(['late']);
    unregister();
    let threw = false;
    try {
      unregister();
    } catch {
      threw = true;
    }
    expect(threw).toBe(false);
  });
});

describe('runShutdownHooksBounded', () => {
  async function loadFreshShutdownModule() {
    vi.resetModules();
    return import('../src/main/shutdown');
  }

  it('resolves before the timeout when all hooks finish', async () => {
    const shutdown = await loadFreshShutdownModule();
    const calls: string[] = [];
    const timeouts: string[] = [];
    shutdown.registerShutdownHook(() => {
      calls.push('fast');
    });

    await shutdown.runShutdownHooksBounded(500, (message) => {
      timeouts.push(message);
    });

    expect(calls).toEqual(['fast']);
    expect(timeouts).toEqual([]);
  });

  it('logs a failing hook and still finishes before the timeout', async () => {
    const shutdown = await loadFreshShutdownModule();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failure = new Error('dispose failed');
    const calls: string[] = [];
    const timeouts: string[] = [];
    shutdown.registerShutdownHook(() => {
      throw failure;
    });
    shutdown.registerShutdownHook(() => {
      calls.push('after failure');
    });

    await shutdown.runShutdownHooksBounded(500, (message) => {
      timeouts.push(message);
    });

    expect(calls).toEqual(['after failure']);
    expect(timeouts).toEqual([]);
    expect(errorSpy).toHaveBeenCalledWith('Pocockpit shutdown hook failed', failure);
  });

  it('resolves on timeout when a hook hangs and reports the timeout', async () => {
    const shutdown = await loadFreshShutdownModule();
    const calls: string[] = [];
    const timeouts: string[] = [];
    shutdown.registerShutdownHook(() => {
      calls.push('fast');
    });
    shutdown.registerShutdownHook(() => new Promise<void>(() => undefined));

    await shutdown.runShutdownHooksBounded(10, (message) => {
      timeouts.push(message);
    });

    expect(calls).toEqual(['fast']);
    expect(timeouts).toEqual(['Pocockpit shutdown timed out after 10 ms; quitting anyway']);
  });
});
