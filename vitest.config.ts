import { defineConfig } from 'vitest/config'
import path from 'path'

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    // mongodb-memory-server spawns `mongod` as a child process and watches its stdout for the
    // "waiting for connections" readiness line. Under Vitest's default `threads` pool that
    // child's stdio is never delivered back on this platform, so every in-memory-Mongo suite
    // times out; the `forks` pool runs each test file in a real child process, where the spawn
    // behaves exactly as it does under plain `node` (and keeps the externalised `mongoose`
    // singleton per-file, so models are never registered twice).
    pool: 'forks',
    // `mongod` is memory- and I/O-hungry, and almost every server suite boots its own instance.
    // Vitest's default (one worker per core) therefore starts ~7 `mongod` processes at once, which
    // starves them all: each misses the harness's 45s launch deadline, burns its four retries and
    // trips the 180s `beforeAll` timeout. Two workers keeps process isolation (so the externalised
    // `mongoose` singleton stays per-file and models are never registered twice) while leaving the
    // machine enough headroom for a `mongod` to come up in a second or two.
    poolOptions: {
      forks: {
        minForks: 1,
        maxForks: 2,
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './client/src'),
      // V2-C-01-08: the previous alias pointed at `./shared/src/schemas.ts`, which does
      // not exist and had no consumer. Resolve the real workspace package name instead
      // so tests never depend on a prebuilt `shared/dist`.
      '@amicure/shared': path.resolve(__dirname, './shared/src/index.ts'),
      'amicure-pharma-shared': path.resolve(__dirname, './shared/src/index.ts'),
    },
  },
})
