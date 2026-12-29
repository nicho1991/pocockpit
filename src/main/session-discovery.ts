import type { DiscoveredSession } from './session-store';

export async function discoverPiSessions(): Promise<readonly DiscoveredSession[]> {
  const pi = await import('@earendil-works/pi-coding-agent');
  const sessions = await pi.SessionManager.listAll();
  return sessions.map((info) => ({
    id: info.id,
    path: info.path,
    workingDirectory: info.cwd,
    firstMessage: info.firstMessage,
    modifiedAt: info.modified.toISOString(),
    ...(info.name !== undefined ? { name: info.name } : {}),
  }));
}
