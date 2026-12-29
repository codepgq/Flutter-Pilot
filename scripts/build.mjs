import { createRequire } from 'node:module';
const { version } = createRequire(import.meta.url)('../package.json');
import * as esbuild from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';
import { jsoncParserEsm } from './esbuild-jsonc.mjs';
await mkdir('dist', { recursive: true });
await copyFile('scripts/pilot-debug.mjs', 'dist/pilot-debug.mjs');
const nodeBundle = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  plugins: [jsoncParserEsm],
};
const options = [
  { entryPoints: ['src/testing/debug-cli.ts'], outfile: 'dist/debug-runner.cjs', ...nodeBundle },
  {
    entryPoints: ['src/browser/test-context.ts'],
    outfile: 'dist/browser-test-context.cjs',
    ...nodeBundle,
  },
  {
    entryPoints: ['src/browser/worker.ts'],
    outfile: 'dist/browser-worker.cjs',
    ...nodeBundle,
  },
  {
    entryPoints: ['src/mcp/bridge.ts'],
    outfile: 'dist/mcp-bridge.cjs',
    banner: { js: `// flutter-pilot ${version}` },
    ...nodeBundle,
  },
  {
    entryPoints: ['src/extension.ts'],
    outfile: 'dist/extension.js',
    ...nodeBundle,
    external: ['vscode'],
    sourcemap: true,
  },
  {
    entryPoints: ['webview/main.tsx'],
    loader: { '.md': 'text' },
    outfile: 'dist/webview.js',
    bundle: true,
    platform: 'browser',
    target: 'es2022',
    format: 'iife',
    sourcemap: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    minify: true,
  },
];
if (process.argv.includes('--watch')) {
  await Promise.all(
    options.map(async (o) => {
      const c = await esbuild.context(o);
      await c.watch();
    }),
  );
} else await Promise.all(options.map((o) => esbuild.build(o)));
