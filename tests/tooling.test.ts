import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

interface PackageManifest {
  readonly scripts?: Readonly<Record<string, string>>;
}

const rootDir = path.resolve(__dirname, '..');

function read(relativePath: string): string {
  return readFileSync(path.join(rootDir, relativePath), 'utf8');
}

describe('test tooling wiring', () => {
  it('exposes npm test and runs it from npm run check', () => {
    const manifest = JSON.parse(read('package.json')) as PackageManifest;
    const scripts = manifest.scripts ?? {};
    const check = scripts['check'] ?? '';

    expect(scripts['test']).toBe('vitest run');
    expect(check).toContain('npm run typecheck');
    expect(check).toContain('npm run lint');
    expect(check).toContain('npm run format:check');
    expect(check).toContain('npm run check:unused-exports');
    expect(check).toContain('npm run check:glossary');
    expect(check).toContain('npm run check:limits');
    expect(check).toContain('npm run check:extension-duplication');
    expect(check).toContain('npm run check:test-source-assertions');
    expect(check).toContain('npm run check:prototype-palette');
    expect(check).toContain('npm run test');
  });

  it('runs the deterministic repository checks before the test suite', () => {
    const manifest = JSON.parse(read('package.json')) as PackageManifest;
    const scripts = manifest.scripts ?? {};
    const check = scripts['check'] ?? '';

    expect(scripts['check:unused-exports']).toBe('node scripts/check-unused-exports.mjs');
    expect(scripts['check:glossary']).toBe('node scripts/check-glossary-vocabulary.mjs');
    expect(scripts['check:limits']).toBe('node scripts/check-input-limits.mjs');
    expect(scripts['check:extension-duplication']).toBe(
      'node scripts/check-extension-duplication.mjs',
    );
    expect(scripts['check:test-source-assertions']).toBe(
      'node scripts/check-test-source-assertions.mjs',
    );
    expect(scripts['check:prototype-palette']).toBe('node scripts/check-prototype-palette.mjs');
    for (const script of [
      'check:unused-exports',
      'check:glossary',
      'check:limits',
      'check:extension-duplication',
      'check:test-source-assertions',
      'check:prototype-palette',
    ]) {
      expect(check.indexOf(`npm run ${script}`)).toBeGreaterThanOrEqual(0);
      expect(check.indexOf(`npm run ${script}`)).toBeLessThan(check.indexOf('npm run test'));
    }
  });

  it('keeps the glossary vocabulary check clean for the current source tree', () => {
    const result = spawnSync(
      process.execPath,
      [path.join(rootDir, 'scripts/check-glossary-vocabulary.mjs')],
      { cwd: rootDir, encoding: 'utf8' },
    );

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('sandbox link');
  }, 20000);

  it('keeps the prototype palette check clean for the current tree', () => {
    const result = spawnSync(
      process.execPath,
      [path.join(rootDir, 'scripts/check-prototype-palette.mjs')],
      { cwd: rootDir, encoding: 'utf8' },
    );

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Prototype palette clean');
  }, 20000);

  it('builds the app before installing the desktop entry', () => {
    const manifest = JSON.parse(read('package.json')) as PackageManifest;
    const scripts = manifest.scripts ?? {};
    const installApp = scripts['install-app'] ?? '';

    expect(installApp).toBe('npm run build && node scripts/install-app.mjs');
  });

  it('runs the relocated Sandbox Python unit tests from npm run check', () => {
    const manifest = JSON.parse(read('package.json')) as PackageManifest;
    const scripts = manifest.scripts ?? {};
    const testSandbox = scripts['test:sandbox'] ?? '';
    const check = scripts['check'] ?? '';

    expect(testSandbox).toContain('python3 -m unittest');
    expect(testSandbox).toContain('tools/kde-sandbox/tests');
    expect(check).toContain('npm run test:sandbox');
  });

  it('locates the relocated Sandbox toolset, proof, and docs in Pocockpit', () => {
    const harness = path.join(rootDir, 'tools/kde-sandbox/kde-harness');
    const proof = path.join(rootDir, 'tools/kde-sandbox/proofs/kde-desktop.py');

    expect(existsSync(harness)).toBe(true);
    expect(statSync(harness).mode & 0o111).not.toBe(0);
    expect(existsSync(proof)).toBe(true);
    expect(statSync(proof).mode & 0o111).not.toBe(0);
    expect(existsSync(path.join(rootDir, 'tools/kde-sandbox/proofs/desktop-timer.py'))).toBe(false);
    expect(read('docs/agents/kde-sandbox.md')).toContain('./tools/kde-sandbox/kde-harness');
    expect(read('docs/adr/0005-nested-sway-kwin-virtual-input.md')).toContain('Nested Desktop');
    expect(read('docs/adr/0006-non-root-sandbox-identity.md')).toContain('uid 1000');
  });

  it('runs the check and build gates in CI', () => {
    const workflow = read('.github/workflows/ci.yml');

    expect(workflow).toMatch(/run: npm run check/);
    expect(workflow).toMatch(/run: npm run build/);
    expect(workflow).not.toMatch(/run: npm run test:sandbox/);
  });

  it('points agents at the pi runtime seams and inner-Sandbox mock proof docs', () => {
    expect(existsSync(path.join(rootDir, 'docs/agents/pi-runtime-seams.md'))).toBe(true);
    expect(read('AGENTS.md')).toContain('docs/agents/pi-runtime-seams.md');
    expect(read('docs/agents/architecture.md')).toContain('docs/agents/pi-runtime-seams.md');
    expect(read('AGENTS.md')).toContain('tools/kde-sandbox/proofs/sandbox-ui-mock/README.md');
    expect(read('docs/agents/kde-sandbox.md')).toContain(
      'tools/kde-sandbox/proofs/sandbox-ui-mock/README.md',
    );
    expect(read('docs/agents/verification.md')).toContain(
      'tools/kde-sandbox/proofs/sandbox-ui-mock/README.md',
    );
  });
});
