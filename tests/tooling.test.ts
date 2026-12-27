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
    expect(check).toContain('npm run test');
  });

  it('builds the app before installing the desktop entry', () => {
    const manifest = JSON.parse(read('package.json')) as PackageManifest;
    const scripts = manifest.scripts ?? {};
    const installApp = scripts['install-app'] ?? '';

    expect(installApp).toBe('npm run build && node scripts/install-app.mjs');
  });

  it('runs the relocated Sandbox Python unit test as an opt-in script', () => {
    const manifest = JSON.parse(read('package.json')) as PackageManifest;
    const scripts = manifest.scripts ?? {};
    const testSandbox = scripts['test:sandbox'] ?? '';
    const check = scripts['check'] ?? '';

    expect(testSandbox).toContain('python3 -m unittest');
    expect(testSandbox).toContain('tools/kde-sandbox/tests');
    expect(check).not.toContain('test:sandbox');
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
  });
});
