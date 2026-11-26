import type { ApiEnv } from './lib/server/apiRouter';

declare global {
  namespace App {
    interface Platform {
      env?: ApiEnv;
      ctx?: {
        waitUntil: (promise: Promise<unknown>) => void;
      };
      cf?: {
        country?: string;
        colo?: string;
        city?: string;
        continent?: string;
      };
    }
  }
}

export {};
