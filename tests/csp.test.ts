import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import electronViteConfig from '../electron.vite.config';

interface DevCspPlugin {
  readonly name?: string;
  readonly apply?: string;
  transformIndexHtml(html: string): string | Promise<string>;
}

interface RendererConfig {
  readonly plugins?: readonly unknown[];
}

const rootDir = path.resolve(__dirname, '..');
const rendererHtmlPath = path.join(rootDir, 'src', 'renderer', 'index.html');

function isDevCspPlugin(value: unknown): value is DevCspPlugin {
  return (
    typeof value === 'object' &&
    value !== null &&
    'name' in value &&
    value.name === 'pocockpit-dev-csp' &&
    'transformIndexHtml' in value &&
    typeof value.transformIndexHtml === 'function'
  );
}

function findDevCspPlugin(): DevCspPlugin {
  const renderer = (electronViteConfig as unknown as { renderer?: RendererConfig }).renderer;
  const plugin = (renderer?.plugins ?? []).find(isDevCspPlugin);
  if (plugin === undefined) {
    throw new Error('pocockpit-dev-csp plugin is not registered on the renderer build');
  }
  return plugin;
}

function rendererHtml(): string {
  return readFileSync(rendererHtmlPath, 'utf8');
}

function extractCsp(html: string): string {
  const match = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html);
  const content = match?.[1];
  if (content === undefined) {
    throw new Error('Content-Security-Policy meta tag not found');
  }
  return content;
}

function directives(csp: string): Map<string, string> {
  const parsed = new Map<string, string>();
  for (const part of csp.split(';')) {
    const trimmed = part.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const [name, ...values] = trimmed.split(/\s+/);
    if (name !== undefined && name.length > 0) {
      parsed.set(name, values.join(' '));
    }
  }
  return parsed;
}

describe('renderer CSP', () => {
  it('ships a production CSP that denies all sources by default', () => {
    const csp = directives(extractCsp(rendererHtml()));

    expect(csp.get('default-src')).toBe("'none'");
    expect(csp.get('script-src')).toBe("'self'");
    expect(csp.get('style-src')).toBe("'self' 'unsafe-inline'");
    expect(csp.get('img-src')).toBe("'self'");
    expect(csp.get('font-src')).toBe("'self'");
    expect(csp.get('connect-src')).toBe("'self'");
    expect(csp.get('object-src')).toBe("'none'");
    expect(csp.get('base-uri')).toBe("'none'");
    expect(csp.get('form-action')).toBe("'none'");
  });

  it('keeps the dev HMR websocket allowance out of the production HTML', () => {
    const csp = extractCsp(rendererHtml());

    expect(csp).not.toContain('ws://');
    expect(csp).not.toContain('localhost');
    expect(csp).not.toContain('127.0.0.1');
  });

  it('registers a serve-only plugin that widens connect-src for vite HMR', async () => {
    const plugin = findDevCspPlugin();

    expect(plugin.apply).toBe('serve');

    const productionHtml = rendererHtml();
    const devHtml = await plugin.transformIndexHtml(productionHtml);

    expect(devHtml).not.toBe(productionHtml);
    const production = directives(extractCsp(productionHtml));
    const dev = directives(extractCsp(devHtml));

    expect(dev.get('connect-src')).toBe("'self' ws://localhost:* ws://127.0.0.1:*");
    expect(dev.get('default-src')).toBe(production.get('default-src'));
    expect(dev.get('script-src')).toBe(production.get('script-src'));
    expect(dev.get('style-src')).toBe(production.get('style-src'));
    expect(dev.get('object-src')).toBe(production.get('object-src'));
    expect(devHtml).toContain('Pocockpit');
  });
});
