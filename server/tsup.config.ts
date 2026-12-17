import { defineConfig } from 'tsup';

// Production bundle. Entry guards like `argv[1] === import.meta.url` break once code is split
// into chunks, so every CLI has its own entry file under src/scripts.
// Production bundle. The shared package ships TypeScript sources, so it is bundled in;
// npm dependencies stay external and are installed in the runtime image.
export default defineConfig({
  entry: {
    index: 'src/index.ts',
    migrate: 'src/scripts/migrateCli.ts',
    seed: 'src/scripts/seedCli.ts',
    'grant-role': 'src/scripts/grantRole.ts',
    'season-rollover': 'src/scripts/seasonRollover.ts',
  },
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  noExternal: [/^@sports-duel\//],
  splitting: true,
  clean: true,
  sourcemap: true,
});
