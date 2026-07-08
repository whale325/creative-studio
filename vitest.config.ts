import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  resolve: {
    alias: {
      // longer prefix first so '@studio/core' wins over '@'
      '@studio/core': path.resolve(__dirname, 'lib/studio-core'),
      '@': path.resolve(__dirname, '.'),
    },
  },
  test: { environment: 'node', include: ['**/*.test.ts'] },
});
