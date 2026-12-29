import type { IAUsageApi } from '../electron/providers/types';

declare global {
  interface Window {
    iaUsage: IAUsageApi;
  }
}

export {};
