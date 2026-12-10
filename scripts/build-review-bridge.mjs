import { build } from 'vite'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function buildReviewBridge(outDir = 'dist', watch = null) {
  return build({
    configFile: false,
    publicDir: false,
    build: {
      outDir,
      watch,
      emptyOutDir: false,
      lib: {
        entry: 'src/features/preview/review-bridge.ts',
        formats: ['iife'],
        name: 'RmcReviewBridge',
        fileName: () => 'review-bridge.js',
      },
    },
  })
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await buildReviewBridge(process.argv[2])
}
