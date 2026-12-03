import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    testTimeout: 45_000,
    hookTimeout: 30_000,
    sequence: { concurrent: false },
  },
})
