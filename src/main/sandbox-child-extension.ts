import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

import { createSandboxExtension } from './sandbox-extension';

export default function sandboxChildExtension(pi: ExtensionAPI): void {
  const factory = createSandboxExtension({ childSession: true });
  void factory(pi);
}
