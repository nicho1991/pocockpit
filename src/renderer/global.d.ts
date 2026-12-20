import type { PocockpitBridge } from '../shared/bridge';

declare global {
  interface Window {
    readonly pocockpit: PocockpitBridge;
  }
}
