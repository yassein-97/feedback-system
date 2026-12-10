import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { buildReviewBridge } from './build-review-bridge.mjs'

try {
  if (existsSync('.env')) process.loadEnvFile('.env')
  await import('../server/config.ts')
} catch (error) {
  console.error(error.message)
  process.exit(1)
}

const outDir = resolve('node_modules', '.cache', 'rmc-review-bridge')
const args = process.argv.slice(2)
const apiOnly = args[0] === '--api-only'
process.env.RMC_DEV_BRIDGE_FILE = resolve(outDir, 'review-bridge.js')
await buildReviewBridge(outDir)
const bridgeWatcher = await buildReviewBridge(outDir, {})

const commands = [['--watch', 'server/index.ts']]
if (!apiOnly) commands.push(['node_modules/vite/bin/vite.js', ...args])
const children = commands.map((args) => spawn(process.execPath, args, { stdio: 'inherit' }))
let stopping = false
function stop(code) {
  if (stopping) return
  stopping = true
  for (const child of children) child.kill()
  void bridgeWatcher.close()
  process.exitCode = code
}
for (const child of children) child.on('exit', (code) => stop(code ?? 1))
process.on('SIGINT', () => stop(130))
process.on('SIGTERM', () => stop(143))
