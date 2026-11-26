import nodeAdapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

function patchSvelteKitFetcher(): Plugin {
  return {
    name: 'patch-sveltekit-getter-fetch',
    enforce: 'pre',
    transform(code, id) {
      const cleanId = id.split('?')[0].replaceAll('\\', '/');
      if (!cleanId.endsWith('/@sveltejs/kit/src/runtime/client/fetcher.js')) {
        return null;
      }
      if (!code.includes('window.fetch = (input, init) => {')) {
        return null;
      }
      const patched = code
        .replace(
          'const native_fetch = window.fetch;',
          `const native_fetch = window.fetch;
function __safeSetWindowFetch(fn) {
  try {
    const desc = Object.getOwnPropertyDescriptor(window, 'fetch');
    if (desc && !desc.writable && !desc.set) return;
    window.fetch = fn;
  } catch {}
}`
        )
        .replaceAll('window.fetch = (input, init) => {', '__safeSetWindowFetch((input, init) => {')
        .replace(/return native_fetch\(input, init\);(\r?\n\t)\};/g, 'return native_fetch(input, init);$1});');
      return { code: patched, map: null };
    },
  };
}

export default defineConfig(async () => {
  const isCloudflareTarget =
    process.env.BUILD_TARGET === 'cloudflare' ||
    process.env.WORKERS_CI === '1' ||
    process.env.CF_PAGES === '1';

  const adapter = isCloudflareTarget
    ? (await import('@sveltejs/adapter-cloudflare')).default()
    : nodeAdapter();

  return {
    envPrefix: ['VITE_', 'PUBLIC_'],
    plugins: [
      patchSvelteKitFetcher(),
      sveltekit({
        adapter,
        preprocess: vitePreprocess(),
      }),
      tailwindcss(),
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
