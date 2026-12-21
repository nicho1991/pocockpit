import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { findCommand } from './command-lookup.mjs';
import { refreshPlasmaShellIconCache } from './plasma-icon-cache.mjs';

export { refreshPlasmaShellIconCache };

const EXEC_RESERVED_CHARS = /[\s"'\\><~|&;$*?#()`]/;
const EXEC_QUOTE_ESCAPES = /[\\"`$]/g;
const BUILD_OUTPUTS = ['dist/renderer/index.html', 'dist/main/index.js', 'dist/preload/index.js'];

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

export function assertBuildOutputs(rootDir) {
  const missing = BUILD_OUTPUTS.filter((output) => !isFile(join(rootDir, output)));
  if (missing.length > 0) {
    throw new Error(
      `missing build output: ${missing.join(', ')}; run npm run build before installing the desktop entry`,
    );
  }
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
  assertBuildOutputs(rootDir);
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
