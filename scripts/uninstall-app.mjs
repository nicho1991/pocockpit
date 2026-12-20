#!/usr/bin/env node
import { uninstallDesktopEntry } from './desktop-entry.mjs';
import { appConfig } from './project.mjs';

try {
  const result = uninstallDesktopEntry({ config: appConfig, env: process.env });
  if (result.removed.length === 0) {
    console.log('Nothing to remove.');
  } else {
    for (const file of result.removed) {
      console.log(`Removed ${file}`);
    }
  }
  if (result.removed.length > 0 && result.menuCache === null) {
    console.log('KDE menu cache tool not found; skipped cache refresh.');
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Pocockpit uninstall-app failed: ${message}`);
  process.exitCode = 1;
}
