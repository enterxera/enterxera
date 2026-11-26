import type { ApiEnv } from './lib/server/apiRouter';

declare global {
  namespace App {
    interface Platform {
      env?: ApiEnv;
      ctx?: {
        waitUntil: (promise: Promise<unknown>) => void;
      };
    }
  }
}

export {};
