import assert from 'node:assert/strict'
import { scryptSync } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import ts from 'typescript'
import { previewsFixtureDirectory } from './fixtures/registered-preview.mjs'

test('the compiled Vercel function imports the emitted JavaScript app', () => {
  const { config } = ts.readConfigFile('tsconfig.json', ts.sys.readFile)
  const { options, errors } = ts.convertCompilerOptionsFromJson(config.compilerOptions, '.')
  assert.deepEqual(errors, [])
  const entrypoint = 'api/rmc.ts'
  const { outputText } = ts.transpileModule(ts.sys.readFile(entrypoint), {
    compilerOptions: options,
    fileName: entrypoint,
  })
  assert.match(outputText, /import\(['"]\.\.\/server\/app\.js['"]\)/)
})

test('the Vercel function keeps API sessions and protected preview paths on the workspace origin', async () => {
  const storage = await mkdtemp(join(tmpdir(), 'rmc-function-test-'))
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const password = 'Temporary fixture password'
  const salt = Buffer.alloc(16, 5)
  Object.assign(process.env, {
    VERCEL: '', TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: '', NODE_ENV: 'production',
    STORAGE_DIR: storage, PREVIEWS_DIR: previewsFixtureDirectory, APP_ORIGIN: origin, OWNER_NAME: 'Test owner',
    OWNER_EMAIL: 'test-owner@example.test', OWNER_PASSWORD_HASH: `scrypt:${salt.toString('hex')}:${scryptSync(password, salt, 64).toString('hex')}`,
  })

  let closeDatabase
  try {
    const { default: handler } = await import('../api/rmc.ts')
    const { db } = await import('../server/data-store.ts')
    closeDatabase = () => db.close()
    server.on('request', handler)

    const call = (path, options) => fetch(`${origin}/api/rmc?${new URLSearchParams({ __rmc_path: path })}`, options)
    assert.deepEqual(await (await call('/api/health')).json(), { status: 'ok' })
    assert.equal((await call('/previews/fixture-page/')).status, 404)
    assert.equal((await call('/index.html')).status, 404)

    const signIn = { method: 'POST', body: JSON.stringify({ email: process.env.OWNER_EMAIL, password }) }
    assert.equal((await call('/api/session', { ...signIn, headers: { 'Content-Type': 'application/json', Origin: 'https://wrong.example.test' } })).status, 403)
    const signedIn = await call('/api/session', { ...signIn, headers: { 'Content-Type': 'application/json', Origin: origin } })
    assert.equal(signedIn.status, 200)
    const cookie = signedIn.headers.get('set-cookie').split(';')[0]
    const authorized = { headers: { Cookie: cookie } }
    assert.deepEqual(await (await call('/api/session', authorized)).json(), { owner: { name: 'Test owner' } })

    assert.equal((await call('/previews/demo/', authorized)).status, 404)
    assert.deepEqual(JSON.parse(await readFile(new URL('../previews/registry.json', import.meta.url), 'utf8')), [])

    const preview = await call('/previews/fixture-page/', authorized)
    assert.equal(preview.status, 200)
    assert.match(preview.headers.get('cache-control'), /no-store/)
    assert.match(await preview.text(), /Registered preview fixture/)
    const stylesheet = await call('/previews/fixture-page/fixture.css', authorized)
    assert.match(stylesheet.headers.get('content-type'), /text\/css/)
    assert.equal((await call('/previews/fixture-page/%2e%2e/registry.json', authorized)).status, 404)
  } finally {
    await new Promise((resolve) => server.close(resolve))
    await closeDatabase?.()
    await rm(storage, { recursive: true, force: true, maxRetries: 5 })
  }
})
