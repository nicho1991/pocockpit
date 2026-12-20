import appConfigJson from './app-config.json';

export interface AppConfig {
  readonly appId: string;
  readonly appName: string;
  readonly productName: string;
  readonly iconName: string;
  readonly desktopId: string;
  readonly desktopName: string;
  readonly ozonePlatform: string;
}

export const APP_CONFIG: AppConfig = appConfigJson;
