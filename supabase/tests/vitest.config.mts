import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['**/*.test.ts'],
    testTimeout: 30_000,
    // Tests share one database and run in order.
    sequence: { concurrent: false },
    fileParallelism: false,
  },
});
