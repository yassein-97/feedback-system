import assert from 'node:assert/strict'
import { test } from 'node:test'
import { credentials, withBrowserServer } from './browser-server.mjs'

const publisher = 'https://preview-fixture.example.com'

test('approved icon fonts render in the sandboxed client preview after reloads', () => withBrowserServer(async ({ browser, origin }) => {
  const staffContext = await browser.newContext()
  const staff = await staffContext.newPage()
  await staff.goto(origin)
  const shared = await staff.evaluate(async ({ credentials, publisher }) => {
    async function post(path, body) {
      const response = await fetch('/api' + path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      if (!response.ok) throw new Error(response.status + ': ' + await response.text())
      return response.json()
    }
    await post('/session', credentials)
    const { project } = await post('/projects', { name: 'Icon font regression', previewUrl: publisher + '/icon-review' })
    const { token } = await post('/portfolios/' + project.portfolioId + '/share', {})
    return { portfolioId: project.portfolioId, token }
  }, { credentials, publisher })

  const guestContext = await browser.newContext()
  const guest = await guestContext.newPage()
  await guest.route(publisher + '/**', (route) => route.abort())
  const requests = []
  guest.on('response', (response) => {
    if (/\/(?:icon-fonts\.css|_fonts\/)/.test(response.url())) requests.push({ status: response.status(), url: response.url() })
  })
  await guest.goto(origin + '/project/' + shared.portfolioId + '#' + shared.token)
  await guest.getByRole('link', { name: 'Open review for Icon font regression', exact: true }).click()

  const preview = guest.frameLocator('iframe[title="Icon Review preview"]')
  const icon = preview.getByLabel('Sample icon')
  async function verifyFont() {
    const font = await icon.evaluate(async (element) => {
      await document.fonts.ready
      return {
        family: getComputedStyle(element).fontFamily,
        status: [...document.fonts].find(({ family }) => family.includes('Fixture Icons'))?.status,
      }
    })
    assert.match(font.family, /Fixture Icons/)
    assert.equal(font.status, 'loaded', JSON.stringify(requests))
  }

  await verifyFont()
  assert.equal(await guest.getByRole('button', { name: 'Reload preview', exact: true }).count(), 0)
  await guest.reload()
  await verifyFont()
  assert.ok(requests.some(({ url, status }) => url.includes('/previews/_fonts/') && status === 200))
}, { serverImport: 'tests/preview-fixture.mjs', importOrigins: publisher }))
