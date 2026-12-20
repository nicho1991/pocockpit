import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { findCommand } from './command-lookup.mjs';

export const PLASMA_SHELL_UNIT = 'plasma-plasmashell.service';
export const PLASMA_SHELL_RESTART_COMMAND = `systemctl --user restart ${PLASMA_SHELL_UNIT}`;
const LINUX_PROCESS_TICKS_PER_SECOND = 100; // USER_HZ, fixed by the Linux ABI

function readBootTimeSeconds(procDir) {
  try {
    const match = /^btime (\d+)$/m.exec(readFileSync(join(procDir, 'stat'), 'utf8'));
    return match === null ? null : Number(match[1]);
  } catch {
    return null;
  }
}

function readProcessStartMs(pid, bootSeconds, procDir) {
  try {
    const stat = readFileSync(join(procDir, pid, 'stat'), 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const startTicks = Number(fields[19]);
    if (!Number.isFinite(startTicks)) {
      return null;
    }
    return bootSeconds * 1000 + (startTicks * 1000) / LINUX_PROCESS_TICKS_PER_SECOND;
  } catch {
    return null;
  }
}

function readProcessDataHome(pid, systemHome, procDir) {
  try {
    const environ = readFileSync(join(procDir, pid, 'environ'), 'utf8').split('\0');
    const read = (key) => {
      const entry = environ.find((variable) => variable.startsWith(`${key}=`));
      const value = entry?.slice(key.length + 1) ?? '';
      return value.length > 0 ? value : null;
    };
    const configured = read('XDG_DATA_HOME');
    if (configured !== null) {
      return configured;
    }
    const home = read('HOME') ?? systemHome;
    return home === null ? null : join(home, '.local', 'share');
  } catch {
    return null;
  }
}

function listPlasmaShells(dataHome, procDir) {
  const bootSeconds = readBootTimeSeconds(procDir);
  if (bootSeconds === null) {
    return [];
  }
  let pids;
  try {
    pids = readdirSync(procDir).filter((entry) => /^\d+$/.test(entry));
  } catch {
    return [];
  }
  const shells = [];
  for (const pid of pids) {
    const processDir = join(procDir, pid);
    try {
      if (readFileSync(join(processDir, 'comm'), 'utf8').trim() !== 'plasmashell') {
        continue;
      }
      if (statSync(processDir).uid !== process.getuid?.()) {
        continue;
      }
    } catch {
      continue;
    }
    const startMs = readProcessStartMs(pid, bootSeconds, procDir);
    if (startMs !== null && readProcessDataHome(pid, homedir(), procDir) === dataHome) {
      shells.push(startMs); // only shells that read the same icon dirs as this install
    }
  }
  return shells;
}

function iconDirectoryCreatedMs(iconDir, existedBefore) {
  try {
    const stats = statSync(iconDir);
    if (stats.birthtimeMs > 0) {
      return stats.birthtimeMs;
    }
  } catch {
    return null;
  }
  return existedBefore ? null : Date.now();
}

function restartPlasmaShell(env) {
  const systemctl = findCommand('systemctl', env);
  if (systemctl === null) {
    return 'unavailable';
  }
  const active = spawnSync(systemctl, ['--user', 'is-active', PLASMA_SHELL_UNIT], {
    encoding: 'utf8',
    env,
    timeout: 10000,
  });
  if (active.error !== undefined || active.stdout.trim() !== 'active') {
    return 'unavailable';
  }
  const restart = spawnSync(systemctl, ['--user', 'restart', PLASMA_SHELL_UNIT], {
    stdio: 'ignore',
    env,
    timeout: 20000,
  });
  return restart.error === undefined && restart.status === 0 ? 'restarted' : 'failed';
}

// KIconLoader caches the hicolor subdirectory list, so a running shell misses new icon dirs.
export function refreshPlasmaShellIconCache({
  iconDir,
  existedBefore,
  dataHome,
  env = process.env,
  platform = process.platform,
  procDir = '/proc',
}) {
  if (platform !== 'linux') {
    return 'unsupported';
  }
  const shells = listPlasmaShells(dataHome, procDir);
  if (shells.length === 0) {
    return 'not-needed';
  }
  const createdMs = iconDirectoryCreatedMs(iconDir, existedBefore);
  if (createdMs === null) {
    return 'unknown';
  }
  if (!shells.some((startMs) => startMs < createdMs)) {
    return 'not-needed';
  }
  return restartPlasmaShell(env);
}

export function plasmaShellRefreshNotice(status) {
  if (status === 'restarted') {
    return 'Restarted the running Plasma shell so it scans the new icon directory.';
  }
  if (status === 'failed' || status === 'unavailable') {
    return `Running Plasma shell predates the icon directory; restart it to see the icon: ${PLASMA_SHELL_RESTART_COMMAND}`;
  }
  return null;
}
