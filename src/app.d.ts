import type { ApiEnv } from './lib/server/apiRouter';
import type { D1DatabaseLike, R2BucketLike } from './lib/server/cfTypes';

declare global {
  namespace App {
    interface Platform {
      env?: ApiEnv & {
        TRANSLATION_LIMIT?: { limit(input: {key:string}): Promise<{success:boolean}> };
        AI?: {
          run(model:string, input:{messages:{role:string;content:string}[];max_tokens:number;temperature:number}):Promise<{response?:string;choices?:{message:{content:string}}[]}>;
          run(model: string, input: {text: string[]}): Promise<{data?: number[][]; response?: number[][]}>;
        };
        DISCOVERY_LIMIT?: { limit(input: {key: string}): Promise<{success: boolean}> };
        DB?: D1DatabaseLike;
        enterxera_db?: D1DatabaseLike;
        MEDIA_BUCKET?: R2BucketLike;
      };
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
