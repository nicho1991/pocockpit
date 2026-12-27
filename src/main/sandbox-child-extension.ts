import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

import { createSandboxExtension } from './sandbox-extension';
import { readRegisteredSandboxSnapshot } from './sandbox-provider';

export default function sandboxChildExtension(pi: ExtensionAPI): void {
  const factory = createSandboxExtension({
    readSnapshot: readRegisteredSandboxSnapshot,
    publishProvider: false,
  });
  void factory(pi);
}
