import { defineConfig } from 'vitest/config'
import path from 'path'

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './client/src'),
      'amicure-pharma-shared': path.resolve(__dirname, './shared/src/schemas.ts'),
    },
  },
})
