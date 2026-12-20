import { spawnSync } from 'node:child_process';
import {
  accessSync,
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

const EXEC_RESERVED_CHARS = /[\s"'\\><~|&;$*?#()`]/;
const EXEC_QUOTE_ESCAPES = /[\\"`$]/g;

export function resolveXdgDataHome(env, homeDir) {
  const configured = env['XDG_DATA_HOME'];
  if (typeof configured === 'string' && configured.length > 0) {
    return configured;
  }
  return join(homeDir, '.local', 'share');
}

export function resolveDesktopPaths(dataHome, config) {
  return {
    desktopPath: join(dataHome, 'applications', config.desktopName),
    iconPath: join(dataHome, 'icons', 'hicolor', 'scalable', 'apps', `${config.iconName}.svg`),
  };
}

export function escapeExecArgument(argument) {
  const escapedFieldCodes = argument.replace(/%/g, '%%');
  if (escapedFieldCodes.length > 0 && !EXEC_RESERVED_CHARS.test(escapedFieldCodes)) {
    return escapedFieldCodes;
  }
  return `"${escapedFieldCodes.replace(EXEC_QUOTE_ESCAPES, '\\$&')}"`;
}

export function renderDesktopEntry({ config, electronBinary, checkoutDir }) {
  const exec = [electronBinary, checkoutDir, `--ozone-platform=${config.ozonePlatform}`]
    .map(escapeExecArgument)
    .join(' ');

  return [
    '[Desktop Entry]',
    'Type=Application',
    'Version=1.0',
    `Name=${config.appName}`,
    `Exec=${exec}`,
    `Icon=${config.iconName}`,
    'Terminal=false',
    'Categories=Development;',
    'StartupNotify=false',
    `StartupWMClass=${config.desktopId}`,
    '',
  ].join('\n');
}

function isFile(filePath) {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function resolveElectronBinary(rootDir) {
  const distBinary = join(rootDir, 'node_modules', 'electron', 'dist', 'electron');
  if (isFile(distBinary)) {
    return distBinary;
  }
  // Fallback for Electron's lazy download; .bin/electron needs node on PATH.
  const binScript = join(rootDir, 'node_modules', '.bin', 'electron');
  if (isFile(binScript)) {
    return binScript;
  }
  throw new Error(
    `Electron binary not found in ${join(rootDir, 'node_modules')}; run npm ci first`,
  );
}

export function validateDesktopEntry(content, desktopName, env = process.env) {
  const validationDir = mkdtempSync(join(tmpdir(), 'pocockpit-desktop-'));
  try {
    const validationFile = join(validationDir, desktopName);
    writeFileSync(validationFile, content, 'utf8');
    const result = spawnSync('desktop-file-validate', [validationFile], { encoding: 'utf8', env });
    if (result.error !== undefined) {
      throw new Error(`could not run desktop-file-validate: ${result.error.message}`);
    }
    if (result.status !== 0) {
      const details = `${result.stdout}${result.stderr}`.trim();
      const suffix = details.length > 0 ? `:\n${details}` : '';
      throw new Error(`desktop-file-validate rejected the generated entry${suffix}`);
    }
  } finally {
    rmSync(validationDir, { recursive: true, force: true });
  }
}

function findCommand(command, env) {
  const pathValue = env['PATH'] ?? '';
  for (const directory of pathValue.split(delimiter)) {
    if (directory.length === 0) {
      continue;
    }
    const candidate = join(directory, command);
    try {
      if (!statSync(candidate).isFile()) {
        continue;
      }
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      continue;
    }
  }
  return null;
}

export function refreshMenuCache(env = process.env) {
  for (const command of ['kbuildsycoca6', 'kbuildsycoca5']) {
    const executable = findCommand(command, env);
    if (executable === null) {
      continue;
    }
    const result = spawnSync(executable, ['--noincremental'], { stdio: 'ignore', env });
    if (result.error !== undefined) {
      console.warn(`Pocockpit: could not run ${command}: ${result.error.message}`);
    } else if (result.status !== 0) {
      console.warn(`Pocockpit: ${command} exited with status ${String(result.status)}`);
    }
    return command;
  }
  return null;
}

// KIconLoader caches the hicolor subdirectory list, so a running shell misses new icon dirs.
const PLASMA_SHELL_UNIT = 'plasma-plasmashell.service';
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

function isNotFoundError(error) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

function removeFile(filePath) {
  let stats;
  try {
    stats = lstatSync(filePath);
  } catch (error) {
    if (isNotFoundError(error)) {
      return false;
    }
    throw error;
  }
  if (!stats.isFile() && !stats.isSymbolicLink()) {
    throw new Error(`refusing to remove non-file path: ${filePath}`);
  }
  unlinkSync(filePath);
  return true;
}

export function installDesktopEntry({
  rootDir,
  config,
  env = process.env,
  homeDir = homedir(),
  platform = process.platform,
  procDir = '/proc',
}) {
  const dataHome = resolveXdgDataHome(env, homeDir);
  const { desktopPath, iconPath } = resolveDesktopPaths(dataHome, config);
  const iconSource = join(rootDir, 'assets', `${config.iconName}.svg`);
  if (!isFile(iconSource)) {
    throw new Error(`icon source not found: ${iconSource}`);
  }
  const electronBinary = resolveElectronBinary(rootDir);
  const content = renderDesktopEntry({ config, electronBinary, checkoutDir: rootDir });

  validateDesktopEntry(content, config.desktopName, env);

  const iconDir = dirname(iconPath);
  const iconDirExisted = existsSync(iconDir);
  mkdirSync(dirname(desktopPath), { recursive: true });
  mkdirSync(iconDir, { recursive: true });
  const written = [];
  try {
    writeFileSync(desktopPath, content, 'utf8');
    written.push(desktopPath);
    copyFileSync(iconSource, iconPath);
    written.push(iconPath);
  } catch (error) {
    for (const file of written) {
      rmSync(file, { force: true });
    }
    throw error;
  }

  const menuCache = refreshMenuCache(env);
  const shellRefresh = refreshPlasmaShellIconCache({
    iconDir,
    existedBefore: iconDirExisted,
    dataHome,
    env,
    platform,
    procDir,
  });
  return { desktopPath, iconPath, electronBinary, menuCache, shellRefresh };
}

export function uninstallDesktopEntry({ config, env = process.env, homeDir = homedir() }) {
  const dataHome = resolveXdgDataHome(env, homeDir);
  const { desktopPath, iconPath } = resolveDesktopPaths(dataHome, config);
  const removed = [];
  for (const file of [desktopPath, iconPath]) {
    if (removeFile(file)) {
      removed.push(file);
    }
  }
  const menuCache = removed.length > 0 ? refreshMenuCache(env) : null;
  return { desktopPath, iconPath, removed, menuCache };
}
