#!/usr/bin/env node
import { installDesktopEntry } from './desktop-entry.mjs';
import { appConfig, rootDir } from './project.mjs';

try {
  const result = installDesktopEntry({ rootDir, config: appConfig, env: process.env });
  console.log(`Installed desktop entry: ${result.desktopPath}`);
  console.log(`Installed icon: ${result.iconPath}`);
  if (result.menuCache === null) {
    console.log('KDE menu cache tool not found; skipped cache refresh.');
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Pocockpit install-app failed: ${message}`);
  process.exitCode = 1;
}
