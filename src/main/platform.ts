const OZONE_PLATFORM_FLAG = '--ozone-platform';
const OZONE_PLATFORM_PREFIX = `${OZONE_PLATFORM_FLAG}=`;

function ozonePlatformFromArgv(argv: readonly string[]): string | null {
  let platform: string | null = null;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) {
      continue;
    }
    if (arg.startsWith(OZONE_PLATFORM_PREFIX)) {
      platform = arg.slice(OZONE_PLATFORM_PREFIX.length);
    } else if (arg === OZONE_PLATFORM_FLAG) {
      const next = argv[index + 1];
      if (next !== undefined) {
        platform = next;
        index += 1;
      }
    }
  }
  return platform;
}

// Mirrors Electron 45's session choice: CLI flag first, then XDG_SESSION_TYPE.
export function isWaylandSession(
  env: NodeJS.ProcessEnv = process.env,
  argv: readonly string[] = process.argv,
): boolean {
  const platform = ozonePlatformFromArgv(argv);
  if (platform !== null) {
    return platform === 'wayland';
  }
  return env['XDG_SESSION_TYPE'] === 'wayland';
}
