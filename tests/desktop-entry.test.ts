import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { APP_CONFIG } from '../src/shared/app-config';
import type { AppConfig } from '../src/shared/app-config';

interface InstallResult {
  readonly desktopPath: string;
  readonly iconPath: string;
  readonly electronBinary: string;
  readonly menuCache: string | null;
  readonly shellRefresh: string;
}

interface UninstallResult {
  readonly desktopPath: string;
  readonly iconPath: string;
  readonly removed: string[];
  readonly menuCache: string | null;
}

interface PlasmaShellRefreshOptions {
  readonly iconDir: string;
  readonly existedBefore: boolean;
  readonly dataHome: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: string;
  readonly procDir?: string;
}

interface DesktopEntryModule {
  resolveXdgDataHome(env: NodeJS.ProcessEnv, homeDir: string): string;
  resolveDesktopPaths(
    dataHome: string,
    config: AppConfig,
  ): { readonly desktopPath: string; readonly iconPath: string };
  escapeExecArgument(argument: string): string;
  renderDesktopEntry(options: {
    readonly config: AppConfig;
    readonly electronBinary: string;
    readonly checkoutDir: string;
  }): string;
  resolveElectronBinary(rootDir: string): string;
  validateDesktopEntry(content: string, desktopName: string, env?: NodeJS.ProcessEnv): void;
  refreshMenuCache(env?: NodeJS.ProcessEnv): string | null;
  refreshPlasmaShellIconCache(options: PlasmaShellRefreshOptions): string;
  installDesktopEntry(options: {
    readonly rootDir: string;
    readonly config: AppConfig;
    readonly env?: NodeJS.ProcessEnv;
    readonly homeDir?: string;
    readonly platform?: string;
    readonly procDir?: string;
  }): InstallResult;
  uninstallDesktopEntry(options: {
    readonly config: AppConfig;
    readonly env?: NodeJS.ProcessEnv;
    readonly homeDir?: string;
  }): UninstallResult;
}

interface FakeProcEntry {
  readonly pid: number;
  readonly comm?: string;
  readonly startTicks: number;
  readonly environ?: Readonly<Record<string, string>>;
}

interface TestEnvironment {
  readonly root: string;
  readonly home: string;
  readonly xdgDataHome: string;
  readonly bin: string;
  readonly procDir: string;
  readonly env: NodeJS.ProcessEnv;
}

const rootDir = path.resolve(__dirname, '..');
const BOOT_TIME_SECONDS = 1_700_000_000;
const OLD_SHELL_TICKS = 100;
const PLASMA_SHELL_UNIT = 'plasma-plasmashell.service';
const cleanups: (() => void)[] = [];
let desktopEntry: DesktopEntryModule;

beforeAll(async () => {
  const modulePath = path.join(rootDir, 'scripts', 'desktop-entry.mjs');
  desktopEntry = (await import(pathToFileURL(modulePath).href)) as DesktopEntryModule;
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

function createTempDirectory(prefix: string): string {
  const directory = mkdtempSync(path.join(tmpdir(), prefix));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

function futureStartTicks(btimeSeconds: number): number {
  return Math.ceil((Date.now() + 60_000 - btimeSeconds * 1000) / 10);
}

function renderProcStat(pid: number, comm: string, startTicks: number): string {
  const fieldsAfterState = [...Array<string>(18).fill('0'), String(startTicks)];
  return `${String(pid)} (${comm}) S ${fieldsAfterState.join(' ')}\n`;
}

function createFakeProc(
  root: string,
  name: string,
  options: { readonly btimeSeconds: number; readonly entries: readonly FakeProcEntry[] },
): string {
  const procDir = path.join(root, name);
  mkdirSync(procDir, { recursive: true });
  writeFileSync(
    path.join(procDir, 'stat'),
    `cpu  0 0 0\nbtime ${String(options.btimeSeconds)}\n`,
    'utf8',
  );
  for (const entry of options.entries) {
    const comm = entry.comm ?? 'plasmashell';
    const processDir = path.join(procDir, String(entry.pid));
    mkdirSync(processDir, { recursive: true });
    writeFileSync(path.join(processDir, 'comm'), `${comm}\n`, 'utf8');
    writeFileSync(
      path.join(processDir, 'stat'),
      renderProcStat(entry.pid, comm, entry.startTicks),
      'utf8',
    );
    const environ = Object.entries(entry.environ ?? {}).map(([key, value]) => `${key}=${value}`);
    writeFileSync(path.join(processDir, 'environ'), `${environ.join('\0')}\0`, 'utf8');
  }
  return procDir;
}

function createEnvironment(): TestEnvironment {
  const root = createTempDirectory('pocockpit-desktop-');
  const home = path.join(root, 'home');
  const xdgDataHome = path.join(root, 'data');
  const bin = path.join(root, 'bin');
  const procDir = createFakeProc(root, 'proc', { btimeSeconds: BOOT_TIME_SECONDS, entries: [] });
  mkdirSync(home, { recursive: true });
  mkdirSync(bin, { recursive: true });
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: home,
    XDG_DATA_HOME: xdgDataHome,
    PATH: bin,
  };
  return { root, home, xdgDataHome, bin, procDir, env };
}

function addExecutable(directory: string, name: string, script: string): string {
  const executablePath = path.join(directory, name);
  writeFileSync(executablePath, `#!/bin/sh\n${script}\n`, 'utf8');
  chmodSync(executablePath, 0o755);
  return executablePath;
}

function addFakeValidator(environment: TestEnvironment, logPath: string): void {
  addExecutable(
    environment.bin,
    'desktop-file-validate',
    'printf \'%s\\n\' "$@" > "$VALIDATE_LOG"\nexit 0',
  );
  environment.env['VALIDATE_LOG'] = logPath;
}

function addFakeMenuCache(environment: TestEnvironment, logPath: string): void {
  addExecutable(environment.bin, 'kbuildsycoca6', 'printf \'%s\\n\' "$@" > "$MENU_LOG"\nexit 0');
  environment.env['MENU_LOG'] = logPath;
}

function addFakeSystemctl(
  environment: TestEnvironment,
  logPath: string,
  options: { readonly isActive?: string; readonly restartStatus?: number } = {},
): void {
  const isActive = options.isActive ?? 'active';
  const restartStatus = options.restartStatus ?? 0;
  addExecutable(
    environment.bin,
    'systemctl',
    [
      'printf \'%s\\n\' "$*" >> "$SYSTEMCTL_LOG"',
      'case "$*" in',
      `  "--user is-active ${PLASMA_SHELL_UNIT}") printf '%s\\n' '${isActive}' ;;`,
      `  "--user restart ${PLASMA_SHELL_UNIT}") exit ${String(restartStatus)} ;;`,
      '  *) exit 1 ;;',
      'esac',
    ].join('\n'),
  );
  environment.env['SYSTEMCTL_LOG'] = logPath;
}

function readLogLines(logPath: string): string[] {
  return readFileSync(logPath, 'utf8')
    .trim()
    .split('\n')
    .filter((line) => line.length > 0);
}

function oldShellEntry(
  dataHome: string,
  options: { readonly pid?: number; readonly environ?: Readonly<Record<string, string>> } = {},
): FakeProcEntry {
  return {
    pid: options.pid ?? 4242,
    startTicks: OLD_SHELL_TICKS,
    environ: options.environ ?? { XDG_DATA_HOME: dataHome, HOME: '/home/tester' },
  };
}

function installedPaths(environment: TestEnvironment): { desktopPath: string; iconPath: string } {
  return desktopEntry.resolveDesktopPaths(environment.xdgDataHome, APP_CONFIG);
}

const BUILD_ARTIFACTS = ['dist/main/index.js', 'dist/preload/index.js', 'dist/renderer/index.html'];

function createCheckoutRoot(environment: TestEnvironment): string {
  const checkout = path.join(environment.root, 'checkout');
  mkdirSync(path.join(checkout, 'assets'), { recursive: true });
  copyFileSync(
    path.join(rootDir, 'assets', `${APP_CONFIG.iconName}.svg`),
    path.join(checkout, 'assets', `${APP_CONFIG.iconName}.svg`),
  );
  for (const artifact of BUILD_ARTIFACTS) {
    const artifactPath = path.join(checkout, artifact);
    mkdirSync(path.dirname(artifactPath), { recursive: true });
    writeFileSync(artifactPath, 'export {};\n', 'utf8');
  }
  const electronBinary = path.join(checkout, 'node_modules', 'electron', 'dist', 'electron');
  mkdirSync(path.dirname(electronBinary), { recursive: true });
  writeFileSync(electronBinary, '#!/bin/sh\n', 'utf8');
  return checkout;
}

function installFixture(environment: TestEnvironment): string {
  addFakeValidator(environment, path.join(environment.root, 'validate.log'));
  return createCheckoutRoot(environment);
}

describe('renderDesktopEntry', () => {
  it('writes a KDE desktop entry that launches Electron in the configured ozone platform', () => {
    const entry = desktopEntry.renderDesktopEntry({
      config: APP_CONFIG,
      electronBinary: '/opt/electron/electron',
      checkoutDir: '/home/user/pocockpit',
    });

    expect(entry.endsWith('\n')).toBe(true);
    expect(entry.split('\n')).toEqual([
      '[Desktop Entry]',
      'Type=Application',
      'Version=1.0',
      `Name=${APP_CONFIG.appName}`,
      `Exec=/opt/electron/electron /home/user/pocockpit --ozone-platform=${APP_CONFIG.ozonePlatform}`,
      `Icon=${APP_CONFIG.iconName}`,
      'Terminal=false',
      'Categories=Development;',
      'StartupNotify=false',
      `StartupWMClass=${APP_CONFIG.desktopId}`,
      '',
    ]);
  });

  it('quotes Exec arguments that contain spaces', () => {
    const entry = desktopEntry.renderDesktopEntry({
      config: APP_CONFIG,
      electronBinary: '/opt/my apps/electron',
      checkoutDir: '/home/user/My Project',
    });

    expect(entry).toContain(
      `Exec="/opt/my apps/electron" "/home/user/My Project" --ozone-platform=${APP_CONFIG.ozonePlatform}`,
    );
  });
});

describe('escapeExecArgument', () => {
  it('leaves plain arguments untouched', () => {
    expect(desktopEntry.escapeExecArgument('/opt/electron')).toBe('/opt/electron');
    expect(desktopEntry.escapeExecArgument('--ozone-platform=wayland')).toBe(
      '--ozone-platform=wayland',
    );
  });

  it('escapes percent signs as desktop-entry field-code markers', () => {
    expect(desktopEntry.escapeExecArgument('100%')).toBe('100%%');
  });

  it('quotes arguments with reserved characters and escapes embedded metacharacters', () => {
    expect(desktopEntry.escapeExecArgument('')).toBe('""');
    expect(desktopEntry.escapeExecArgument('with space')).toBe('"with space"');
    expect(desktopEntry.escapeExecArgument('quote"inside')).toBe('"quote\\"inside"');
    expect(desktopEntry.escapeExecArgument('cost$5')).toBe('"cost\\$5"');
    expect(desktopEntry.escapeExecArgument('back`tick')).toBe('"back\\`tick"');
    expect(desktopEntry.escapeExecArgument('back\\slash')).toBe('"back\\\\slash"');
  });
});

describe('path resolution helpers', () => {
  it('prefers XDG_DATA_HOME and falls back to ~/.local/share', () => {
    expect(desktopEntry.resolveXdgDataHome({ XDG_DATA_HOME: '/custom/data' }, '/home/user')).toBe(
      '/custom/data',
    );
    expect(desktopEntry.resolveXdgDataHome({ XDG_DATA_HOME: '' }, '/home/user')).toBe(
      '/home/user/.local/share',
    );
    expect(desktopEntry.resolveXdgDataHome({}, '/home/user')).toBe('/home/user/.local/share');
  });

  it('resolves the desktop entry and icon paths under the data home', () => {
    expect(desktopEntry.resolveDesktopPaths('/data', APP_CONFIG)).toEqual({
      desktopPath: `/data/applications/${APP_CONFIG.desktopName}`,
      iconPath: `/data/icons/hicolor/scalable/apps/${APP_CONFIG.iconName}.svg`,
    });
  });

  it('prefers the Electron dist binary, then .bin/electron, and fails when neither exists', () => {
    const root = createTempDirectory('pocockpit-electron-');
    expect(() => desktopEntry.resolveElectronBinary(root)).toThrow(/Electron binary not found/);

    const binElectron = path.join(root, 'node_modules', '.bin', 'electron');
    mkdirSync(path.dirname(binElectron), { recursive: true });
    writeFileSync(binElectron, '#!/usr/bin/env node\n', 'utf8');
    expect(desktopEntry.resolveElectronBinary(root)).toBe(binElectron);

    const distElectron = path.join(root, 'node_modules', 'electron', 'dist', 'electron');
    mkdirSync(path.dirname(distElectron), { recursive: true });
    writeFileSync(distElectron, '#!/bin/sh\n', 'utf8');
    expect(desktopEntry.resolveElectronBinary(root)).toBe(distElectron);
  });
});

describe('validateDesktopEntry', () => {
  it('validates the generated entry in a temporary file and cleans it up', () => {
    const environment = createEnvironment();
    const validateLog = path.join(environment.root, 'validate.log');
    addFakeValidator(environment, validateLog);

    desktopEntry.validateDesktopEntry('entry content', APP_CONFIG.desktopName, environment.env);

    const lines = readLogLines(validateLog);
    expect(lines).toHaveLength(1);
    const validationFile = lines[0] ?? '';
    expect(path.basename(validationFile)).toBe(APP_CONFIG.desktopName);
    expect(validationFile).toContain('pocockpit-desktop-');
    expect(existsSync(validationFile)).toBe(false);
  });

  it('rejects the generated entry when desktop-file-validate exits non-zero', () => {
    const environment = createEnvironment();
    addExecutable(
      environment.bin,
      'desktop-file-validate',
      'echo "error: invalid desktop entry" >&2\nexit 1',
    );

    expect(() => {
      desktopEntry.validateDesktopEntry('content', APP_CONFIG.desktopName, environment.env);
    }).toThrow(/desktop-file-validate rejected the generated entry:\nerror: invalid desktop entry/);
  });

  it('fails loudly when desktop-file-validate is not available', () => {
    const environment = createEnvironment();

    expect(() => {
      desktopEntry.validateDesktopEntry('content', APP_CONFIG.desktopName, environment.env);
    }).toThrow(/could not run desktop-file-validate/);
  });
});

describe('refreshMenuCache', () => {
  it('prefers kbuildsycoca6 over kbuildsycoca5', () => {
    const environment = createEnvironment();
    const log6 = path.join(environment.root, 'menu6.log');
    const log5 = path.join(environment.root, 'menu5.log');
    addExecutable(environment.bin, 'kbuildsycoca6', 'printf \'%s\\n\' "$@" > "$MENU6_LOG"\nexit 0');
    addExecutable(environment.bin, 'kbuildsycoca5', 'printf \'%s\\n\' "$@" > "$MENU5_LOG"\nexit 0');
    const env: NodeJS.ProcessEnv = { ...environment.env, MENU6_LOG: log6, MENU5_LOG: log5 };

    expect(desktopEntry.refreshMenuCache(env)).toBe('kbuildsycoca6');
    expect(readLogLines(log6)).toEqual(['--noincremental']);
    expect(existsSync(log5)).toBe(false);
  });

  it('falls back to kbuildsycoca5 when kbuildsycoca6 is absent', () => {
    const environment = createEnvironment();
    const log5 = path.join(environment.root, 'menu5.log');
    addExecutable(environment.bin, 'kbuildsycoca5', 'printf \'%s\\n\' "$@" > "$MENU5_LOG"\nexit 0');
    const env: NodeJS.ProcessEnv = { ...environment.env, MENU5_LOG: log5 };

    expect(desktopEntry.refreshMenuCache(env)).toBe('kbuildsycoca5');
    expect(readLogLines(log5)).toEqual(['--noincremental']);
  });

  it('returns null when no KDE menu cache tool is installed', () => {
    const environment = createEnvironment();

    expect(desktopEntry.refreshMenuCache(environment.env)).toBeNull();
  });

  it('warns but still reports the tool when it exits non-zero', () => {
    const environment = createEnvironment();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    addExecutable(environment.bin, 'kbuildsycoca6', 'exit 1');

    expect(desktopEntry.refreshMenuCache(environment.env)).toBe('kbuildsycoca6');
    expect(warnSpy).toHaveBeenCalledWith('Pocockpit: kbuildsycoca6 exited with status 1');
  });
});

describe('refreshPlasmaShellIconCache', () => {
  function refreshSetup(
    options: {
      readonly shellStartTicks?: number;
      readonly shellDataHome?: string;
      readonly comm?: string;
      readonly isActive?: string;
      readonly restartStatus?: number;
      readonly withSystemctl?: boolean;
      readonly createIconDir?: boolean;
      readonly platform?: string;
      readonly hasProcStat?: boolean;
    } = {},
  ): {
    readonly environment: TestEnvironment;
    readonly systemctlLog: string;
    readonly iconDir: string;
    readonly refresh: (override?: Partial<PlasmaShellRefreshOptions>) => string;
  } {
    const environment = createEnvironment();
    const systemctlLog = path.join(environment.root, 'systemctl.log');
    const shellDataHome = options.shellDataHome ?? environment.xdgDataHome;
    const procDir = createFakeProc(environment.root, 'proc-shell', {
      btimeSeconds: BOOT_TIME_SECONDS,
      entries: [
        {
          pid: 4242,
          comm: options.comm ?? 'plasmashell',
          startTicks: options.shellStartTicks ?? OLD_SHELL_TICKS,
          environ: { XDG_DATA_HOME: shellDataHome, HOME: environment.home },
        },
      ],
    });
    if (options.hasProcStat === false) {
      rmSync(path.join(procDir, 'stat'), { force: true });
    }
    const iconDir = path.join(environment.root, 'icon-dir');
    if (options.createIconDir !== false) {
      mkdirSync(iconDir, { recursive: true });
    }
    if (options.withSystemctl !== false) {
      addFakeSystemctl(environment, systemctlLog, {
        ...(options.isActive !== undefined ? { isActive: options.isActive } : {}),
        ...(options.restartStatus !== undefined ? { restartStatus: options.restartStatus } : {}),
      });
    }
    return {
      environment,
      systemctlLog,
      iconDir,
      refresh: (override = {}) =>
        desktopEntry.refreshPlasmaShellIconCache({
          iconDir,
          existedBefore: false,
          dataHome: environment.xdgDataHome,
          env: environment.env,
          platform: options.platform ?? 'linux',
          procDir,
          ...override,
        }),
    };
  }

  it('returns unsupported on non-Linux platforms without inspecting processes', () => {
    const setup = refreshSetup({ platform: 'darwin' });

    expect(setup.refresh()).toBe('unsupported');
    expect(existsSync(setup.systemctlLog)).toBe(false);
  });

  it('returns not-needed when no plasmashell process is running', () => {
    const setup = refreshSetup({ comm: 'bash' });

    expect(setup.refresh()).toBe('not-needed');
    expect(existsSync(setup.systemctlLog)).toBe(false);
  });

  it('returns not-needed when /proc/stat has no boot time', () => {
    const setup = refreshSetup({ hasProcStat: false });

    expect(setup.refresh()).toBe('not-needed');
    expect(existsSync(setup.systemctlLog)).toBe(false);
  });

  it('ignores a plasmashell that reads another data home', () => {
    const setup = refreshSetup({ shellDataHome: '/home/other/.local/share' });

    expect(setup.refresh()).toBe('not-needed');
    expect(existsSync(setup.systemctlLog)).toBe(false);
  });

  it('returns not-needed when the shell started after the icon directory was created', () => {
    const setup = refreshSetup({ shellStartTicks: futureStartTicks(BOOT_TIME_SECONDS) });

    expect(setup.refresh()).toBe('not-needed');
    expect(existsSync(setup.systemctlLog)).toBe(false);
  });

  it('returns unknown when the icon directory does not exist', () => {
    const setup = refreshSetup({ createIconDir: false });

    expect(setup.refresh({ iconDir: path.join(setup.environment.root, 'missing-icon-dir') })).toBe(
      'unknown',
    );
    expect(existsSync(setup.systemctlLog)).toBe(false);
  });

  it('restarts an older shell that shares the icon directory', () => {
    const setup = refreshSetup();

    expect(setup.refresh()).toBe('restarted');
    expect(readLogLines(setup.systemctlLog)).toEqual([
      `--user is-active ${PLASMA_SHELL_UNIT}`,
      `--user restart ${PLASMA_SHELL_UNIT}`,
    ]);
  });

  it('returns unavailable without restarting when systemctl is missing', () => {
    const setup = refreshSetup({ withSystemctl: false });

    expect(setup.refresh()).toBe('unavailable');
    expect(existsSync(setup.systemctlLog)).toBe(false);
  });

  it('returns unavailable and does not restart when the shell unit is inactive', () => {
    const setup = refreshSetup({ isActive: 'inactive' });

    expect(setup.refresh()).toBe('unavailable');
    expect(readLogLines(setup.systemctlLog)).toEqual([`--user is-active ${PLASMA_SHELL_UNIT}`]);
  });

  it('returns failed when the restart command exits non-zero', () => {
    const setup = refreshSetup({ restartStatus: 1 });

    expect(setup.refresh()).toBe('failed');
    expect(readLogLines(setup.systemctlLog)).toEqual([
      `--user is-active ${PLASMA_SHELL_UNIT}`,
      `--user restart ${PLASMA_SHELL_UNIT}`,
    ]);
  });
});

describe('installDesktopEntry', () => {
  it('installs the desktop entry, icon and menu cache refresh into a temporary data home', () => {
    const environment = createEnvironment();
    const validateLog = path.join(environment.root, 'validate.log');
    const menuLog = path.join(environment.root, 'menu.log');
    addFakeValidator(environment, validateLog);
    addFakeMenuCache(environment, menuLog);
    const checkout = createCheckoutRoot(environment);

    const result = desktopEntry.installDesktopEntry({
      rootDir: checkout,
      config: APP_CONFIG,
      env: environment.env,
      homeDir: environment.home,
      procDir: environment.procDir,
    });

    const { desktopPath, iconPath } = installedPaths(environment);
    expect(result.desktopPath).toBe(desktopPath);
    expect(result.iconPath).toBe(iconPath);
    expect(result.electronBinary).toBe(desktopEntry.resolveElectronBinary(checkout));
    expect(result.menuCache).toBe('kbuildsycoca6');
    expect(result.shellRefresh).toBe('not-needed');
    expect(readFileSync(desktopPath, 'utf8')).toBe(
      desktopEntry.renderDesktopEntry({
        config: APP_CONFIG,
        electronBinary: result.electronBinary,
        checkoutDir: checkout,
      }),
    );
    expect(readFileSync(iconPath, 'utf8')).toBe(
      readFileSync(path.join(checkout, 'assets', `${APP_CONFIG.iconName}.svg`), 'utf8'),
    );
    expect(readLogLines(validateLog)).toHaveLength(1);
    expect(readLogLines(menuLog)).toEqual(['--noincremental']);
    expect(existsSync(path.join(environment.home, '.local'))).toBe(false);
    expect(existsSync(path.join(environment.home, '.config'))).toBe(false);
  });

  it('falls back to ~/.local/share when XDG_DATA_HOME is unset', () => {
    const environment = createEnvironment();
    const checkout = installFixture(environment);
    const env: NodeJS.ProcessEnv = { ...environment.env };
    delete env['XDG_DATA_HOME'];

    const result = desktopEntry.installDesktopEntry({
      rootDir: checkout,
      config: APP_CONFIG,
      env,
      homeDir: environment.home,
      procDir: environment.procDir,
    });

    expect(result.desktopPath).toBe(
      path.join(environment.home, '.local', 'share', 'applications', APP_CONFIG.desktopName),
    );
    expect(existsSync(result.desktopPath)).toBe(true);
    expect(existsSync(result.iconPath)).toBe(true);
  });

  it('writes nothing when desktop-file-validate rejects the generated entry', () => {
    const environment = createEnvironment();
    addExecutable(
      environment.bin,
      'desktop-file-validate',
      'echo "error: invalid desktop entry" >&2\nexit 1',
    );
    const checkout = createCheckoutRoot(environment);
    const { desktopPath, iconPath } = installedPaths(environment);

    expect(() =>
      desktopEntry.installDesktopEntry({
        rootDir: checkout,
        config: APP_CONFIG,
        env: environment.env,
        homeDir: environment.home,
        procDir: environment.procDir,
      }),
    ).toThrow(/desktop-file-validate rejected the generated entry/);
    expect(existsSync(desktopPath)).toBe(false);
    expect(existsSync(iconPath)).toBe(false);
    expect(existsSync(path.join(environment.xdgDataHome, 'applications'))).toBe(false);
  });

  it('writes nothing when desktop-file-validate is missing', () => {
    const environment = createEnvironment();
    const checkout = createCheckoutRoot(environment);
    const { desktopPath } = installedPaths(environment);

    expect(() =>
      desktopEntry.installDesktopEntry({
        rootDir: checkout,
        config: APP_CONFIG,
        env: environment.env,
        homeDir: environment.home,
        procDir: environment.procDir,
      }),
    ).toThrow(/could not run desktop-file-validate/);
    expect(existsSync(desktopPath)).toBe(false);
  });

  it('fails before writing when the checkout has no icon asset', () => {
    const environment = createEnvironment();
    const emptyRoot = createTempDirectory('pocockpit-empty-root-');

    expect(() =>
      desktopEntry.installDesktopEntry({
        rootDir: emptyRoot,
        config: APP_CONFIG,
        env: environment.env,
        homeDir: environment.home,
        procDir: environment.procDir,
      }),
    ).toThrow(/icon source not found/);
    expect(existsSync(environment.xdgDataHome)).toBe(false);
  });

  it('fails before writing when a build output is missing', () => {
    for (const artifact of BUILD_ARTIFACTS) {
      const environment = createEnvironment();
      const checkout = installFixture(environment);
      rmSync(path.join(checkout, artifact), { force: true });
      const { desktopPath, iconPath } = installedPaths(environment);

      expect(() =>
        desktopEntry.installDesktopEntry({
          rootDir: checkout,
          config: APP_CONFIG,
          env: environment.env,
          homeDir: environment.home,
          procDir: environment.procDir,
        }),
      ).toThrow(
        `missing build output: ${artifact}; run npm run build before installing the desktop entry`,
      );
      expect(existsSync(desktopPath)).toBe(false);
      expect(existsSync(iconPath)).toBe(false);
      expect(existsSync(environment.xdgDataHome)).toBe(false);
    }
  });

  it('removes a partially written desktop entry when copying the icon fails', () => {
    const environment = createEnvironment();
    addFakeValidator(environment, path.join(environment.root, 'validate.log'));
    const checkout = createCheckoutRoot(environment);
    const { desktopPath, iconPath } = installedPaths(environment);
    mkdirSync(iconPath, { recursive: true });

    expect(() =>
      desktopEntry.installDesktopEntry({
        rootDir: checkout,
        config: APP_CONFIG,
        env: environment.env,
        homeDir: environment.home,
        procDir: environment.procDir,
      }),
    ).toThrow();
    expect(existsSync(desktopPath)).toBe(false);
    expect(existsSync(iconPath)).toBe(true);
  });

  it('restarts an older Plasma shell that shares the new icon directory', () => {
    const environment = createEnvironment();
    addFakeValidator(environment, path.join(environment.root, 'validate.log'));
    const systemctlLog = path.join(environment.root, 'systemctl.log');
    addFakeSystemctl(environment, systemctlLog);
    const procDir = createFakeProc(environment.root, 'proc-install', {
      btimeSeconds: BOOT_TIME_SECONDS,
      entries: [oldShellEntry(environment.xdgDataHome)],
    });

    const checkout = createCheckoutRoot(environment);

    const result = desktopEntry.installDesktopEntry({
      rootDir: checkout,
      config: APP_CONFIG,
      env: environment.env,
      homeDir: environment.home,
      procDir,
    });

    expect(result.shellRefresh).toBe('restarted');
    expect(readLogLines(systemctlLog)).toEqual([
      `--user is-active ${PLASMA_SHELL_UNIT}`,
      `--user restart ${PLASMA_SHELL_UNIT}`,
    ]);
  });
});

describe('uninstallDesktopEntry', () => {
  it('removes only the installed desktop entry and icon and is idempotent', () => {
    const environment = createEnvironment();
    addFakeValidator(environment, path.join(environment.root, 'validate.log'));
    const menuLog = path.join(environment.root, 'menu.log');
    addFakeMenuCache(environment, menuLog);
    const checkout = createCheckoutRoot(environment);
    desktopEntry.installDesktopEntry({
      rootDir: checkout,
      config: APP_CONFIG,
      env: environment.env,
      homeDir: environment.home,
      procDir: environment.procDir,
    });
    const { desktopPath, iconPath } = installedPaths(environment);
    const otherEntry = path.join(environment.xdgDataHome, 'applications', 'another.desktop');
    const otherIcon = path.join(
      environment.xdgDataHome,
      'icons',
      'hicolor',
      'scalable',
      'apps',
      'another.svg',
    );
    writeFileSync(otherEntry, 'untouched', 'utf8');
    writeFileSync(otherIcon, 'untouched', 'utf8');

    const first = desktopEntry.uninstallDesktopEntry({
      config: APP_CONFIG,
      env: environment.env,
      homeDir: environment.home,
    });

    expect(first.removed).toEqual([desktopPath, iconPath]);
    expect(first.menuCache).toBe('kbuildsycoca6');
    expect(existsSync(desktopPath)).toBe(false);
    expect(existsSync(iconPath)).toBe(false);
    expect(existsSync(otherEntry)).toBe(true);
    expect(existsSync(otherIcon)).toBe(true);

    const second = desktopEntry.uninstallDesktopEntry({
      config: APP_CONFIG,
      env: environment.env,
      homeDir: environment.home,
    });
    expect(second.removed).toEqual([]);
    expect(second.menuCache).toBeNull();
  });

  it('is safe when nothing is installed and does not run the menu cache tool', () => {
    const environment = createEnvironment();
    const menuLog = path.join(environment.root, 'menu.log');
    addFakeMenuCache(environment, menuLog);

    const result = desktopEntry.uninstallDesktopEntry({
      config: APP_CONFIG,
      env: environment.env,
      homeDir: environment.home,
    });

    expect(result.removed).toEqual([]);
    expect(result.menuCache).toBeNull();
    expect(existsSync(menuLog)).toBe(false);
  });

  it('refuses to remove a directory at the desktop entry path', () => {
    const environment = createEnvironment();
    const { desktopPath } = installedPaths(environment);
    mkdirSync(desktopPath, { recursive: true });

    expect(() =>
      desktopEntry.uninstallDesktopEntry({
        config: APP_CONFIG,
        env: environment.env,
        homeDir: environment.home,
      }),
    ).toThrow(/refusing to remove non-file path/);
    expect(existsSync(desktopPath)).toBe(true);
  });

  it('removes a symlink at the desktop entry path without touching its target', () => {
    const environment = createEnvironment();
    const { desktopPath } = installedPaths(environment);
    const target = path.join(environment.root, 'outside-file');
    mkdirSync(path.dirname(desktopPath), { recursive: true });
    writeFileSync(target, 'keep me', 'utf8');
    symlinkSync(target, desktopPath);

    const result = desktopEntry.uninstallDesktopEntry({
      config: APP_CONFIG,
      env: environment.env,
      homeDir: environment.home,
    });

    expect(result.removed).toEqual([desktopPath]);
    expect(existsSync(desktopPath)).toBe(false);
    expect(readFileSync(target, 'utf8')).toBe('keep me');
  });
});

describe('uninstall-app CLI', () => {
  it('removes an installed entry with the temporary environment and is safe to rerun', () => {
    const environment = createEnvironment();
    const { desktopPath, iconPath } = installedPaths(environment);
    mkdirSync(path.dirname(desktopPath), { recursive: true });
    mkdirSync(path.dirname(iconPath), { recursive: true });
    writeFileSync(desktopPath, '[Desktop Entry]\n', 'utf8');
    writeFileSync(iconPath, '<svg/>', 'utf8');
    const unrelated = path.join(environment.xdgDataHome, 'applications', 'other.desktop');
    writeFileSync(unrelated, 'keep', 'utf8');

    const run = (): { status: number | null; output: string } => {
      const result = spawnSync(
        process.execPath,
        [path.join(rootDir, 'scripts', 'uninstall-app.mjs')],
        {
          cwd: rootDir,
          env: environment.env,
          encoding: 'utf8',
        },
      );
      return { status: result.status, output: `${result.stdout}${result.stderr}` };
    };

    const first = run();
    expect(first.status).toBe(0);
    expect(first.output).toContain(`Removed ${desktopPath}`);
    expect(first.output).toContain(`Removed ${iconPath}`);
    expect(first.output).toContain('KDE menu cache tool not found; skipped cache refresh.');
    expect(existsSync(desktopPath)).toBe(false);
    expect(existsSync(iconPath)).toBe(false);
    expect(existsSync(unrelated)).toBe(true);

    const second = run();
    expect(second.status).toBe(0);
    expect(second.output).toContain('Nothing to remove.');
  });
});
