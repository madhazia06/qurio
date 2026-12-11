// Bundles src/vercel.ts into api/index.mjs, the single file Vercel runs as a function.
// Run `npm run build:vercel` after changing anything under src/, then commit api/index.mjs.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/vercel.ts'],
  outfile: 'api/index.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  packages: 'external',
  logLevel: 'info',
});
