import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    server: 'src/server.ts',
    worker: 'src/worker.ts',
    seed: 'src/scripts/seed.ts',
    bootstrap: 'src/scripts/bootstrap.ts',
    whatsapp: 'src/scripts/whatsapp.ts',
    demoPrepare: 'src/scripts/demoPrepare.ts',
  },
  format: 'esm',
  target: 'node20',
  outDir: 'dist',
  clean: true,
  // The shared workspace package ships TypeScript source, so bundle it in.
  noExternal: ['@schoolbridge/shared'],
});
