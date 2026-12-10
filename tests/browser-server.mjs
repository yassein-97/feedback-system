import { spawn } from 'node:child_process'
import { randomBytes, scryptSync } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { previewsFixtureDirectory } from './fixtures/registered-preview.mjs'

export const credentials = { email: 'browser-owner@example.test', password: 'Temporary browser test password' }

async function availablePort() {
  const listener = createServer()
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const { port } = listener.address()
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()))
  return port
}

export async function withBrowserServer(work, { serverImport, importOrigins = '', googleClientId = '' } = {}) {
  if (!existsSync('dist/index.html') || !existsSync('dist/review-bridge.js')) {
    throw new Error('Run npm run build before starting the browser suite.')
  }
  const port = await availablePort()
  const origin = 'http://127.0.0.1:' + port
  const storage = mkdtempSync(join(tmpdir(), 'rmc-browser-test-'))
  const salt = randomBytes(16)
  const digest = scryptSync(credentials.password, salt, 64)
  const preload = serverImport ? ['--import', pathToFileURL(resolve(serverImport)).href] : []
  const child = spawn(process.execPath, [...preload, 'server/index.ts'], {
    env: {
      ...process.env,
      VERCEL: '', TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: '',
      NODE_ENV: 'production', APP_ORIGIN: origin, API_PORT: String(port), API_HOST: '127.0.0.1',
      OWNER_EMAIL: credentials.email, OWNER_NAME: 'Browser QA',
      OWNER_PASSWORD_HASH: 'scrypt:' + salt.toString('hex') + ':' + digest.toString('hex'),
      STORAGE_DIR: storage, PREVIEWS_DIR: previewsFixtureDirectory, PREVIEW_IMPORT_ORIGINS: importOrigins, GOOGLE_CLIENT_ID: googleClientId,
      TRUST_PROXY: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  child.stdout.on('data', (buffer) => { log += buffer.toString() })
  child.stderr.on('data', (buffer) => { log += buffer.toString() })
  const stopped = once(child, 'close')
  let browser
  try {
    const deadline = Date.now() + 15_000
    while (true) {
      const response = await fetch(origin + '/api/health', { signal: AbortSignal.timeout(500) }).catch(() => undefined)
      if (response?.ok) break
      if (child.exitCode !== null || Date.now() >= deadline) throw new Error('Browser test API did not start.\n' + log)
      await wait(100)
    }
    const executablePath = process.env.BROWSER_TEST_EXECUTABLE
    browser = await chromium.launch({
      executablePath,
      channel: !executablePath && !existsSync(chromium.executablePath()) ? 'chrome' : undefined,
      timeout: 12_000,
    })
    await work({ browser, origin, databaseFile: join(storage, 'margin.sqlite'), serverLog: () => log })
  } finally {
    await browser?.close()
    child.kill()
    await stopped
    rmSync(storage, { recursive: true, force: true, maxRetries: 5 })
  }
}
