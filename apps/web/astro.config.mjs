import { defineConfig } from 'astro/config';
import node from '@astrojs/node';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { adminDevelopmentPlugin } from './src/admin-development.ts';
import '@weava/core/http-runtime';
import {workspaceAliases} from '../../scripts/workspace-aliases.ts';
const adapter = node({ mode: 'standalone' });
const configureAdapter = adapter.hooks['astro:config:done'];
adapter.hooks['astro:config:done'] = (context) => configureAdapter({
  ...context,
  setAdapter(value) {
    context.setAdapter({ ...value, serverEntrypoint: fileURLToPath(new URL('./src/server-entry.ts', import.meta.url)) });
  },
});
export default defineConfig({
  output: 'server',
  ...(process.env.WEAVA_BUILD_CACHE ? { cacheDir: process.env.WEAVA_BUILD_CACHE } : {}),
  ...(process.env.WEAVA_BUILD_OUTPUT ? { outDir: join(process.env.WEAVA_BUILD_OUTPUT, 'web') } : {}),
  adapter,
  server: { port: 4322, host: '127.0.0.1' },
  vite: {
    plugins: [adminDevelopmentPlugin()],
    resolve: {
      alias: workspaceAliases(fileURLToPath(new URL('../..', import.meta.url))),
    },
    ssr: { external: ['better-sqlite3', 'sharp'] },
  },
  build: { inlineStylesheets: 'never' },
});
