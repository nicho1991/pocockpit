import { readFileSync } from 'node:fs';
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

  it('runs the check and build gates in CI', () => {
    const workflow = read('.github/workflows/ci.yml');

    expect(workflow).toMatch(/run: npm run check/);
    expect(workflow).toMatch(/run: npm run build/);
  });
});
