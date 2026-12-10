import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { credentials, withBrowserServer } from './browser-server.mjs'

async function assertFits(page, targets) {
  const { width } = page.viewportSize()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= width, 'Analytics has no horizontal overflow')
  for (const target of targets) {
    const bounds = await target.boundingBox()
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width, `${target} fits within the viewport`)
    assert.ok(bounds.width >= 44 && bounds.height >= 44, `${target} has a 44px touch target`)
  }
}

async function assertTableFits(table) {
  assert.equal(await table.evaluate(({ parentElement }) => parentElement.scrollWidth <= parentElement.clientWidth), true)
}

async function readExport(page, button, filename) {
  const download = page.waitForEvent('download')
  await button.tap()
  const csv = await download
  assert.equal(csv.suggestedFilename(), filename)
  return readFile(await csv.path(), 'utf8')
}

test('phone analytics supports charts, reporting, and audit actions while desktop keeps the tables', { timeout: 60_000 }, async () => {
  await withBrowserServer(async ({ browser, origin }) => {
    const phone = await browser.newContext({ viewport: { width: 320, height: 712 }, isMobile: true, hasTouch: true, acceptDownloads: true })
    const page = await phone.newPage()
    page.setDefaultTimeout(10_000)
    await page.goto(origin)
    await page.getByLabel('Email', { exact: true }).fill(credentials.email)
    await page.getByLabel('Password', { exact: true }).fill(credentials.password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).tap()
    await page.getByRole('heading', { name: 'No projects yet', exact: true }).waitFor()

    async function mutate(path, method, data) {
      return page.evaluate(async ({ path, method, data }) => {
        const response = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
        return { status: response.status, data: await response.json() }
      }, { path, method, data })
    }

    async function create(name) {
      const result = await mutate('/api/projects', 'POST', { previewId: 'fixture-page', name })
      assert.equal(result.status, 201, JSON.stringify(result.data))
      return result.data.project
    }

    const launch = await create('RegistrationConfirmationAndCampaignDetails')
    const completed = await create('Membership campaign')
    const reason = 'Campaign complete, see RegistrationConfirmationFollowUpNotes for details.'
    const archive = await mutate('/api/projects/' + completed.id + '/archive', 'PATCH', { archived: true, reason })
    assert.equal(archive.status, 200, JSON.stringify(archive.data))

    const nav = page.getByRole('navigation', { name: 'Workspace' })
    const analytics = nav.getByRole('button', { name: 'Analytics', exact: true })
    const projects = nav.getByRole('button', { name: 'Projects', exact: true })
    await analytics.tap()
    await page.getByRole('region', { name: 'Workspace overview' }).waitFor()
    assert.equal(await analytics.getAttribute('aria-current'), 'page')

    const tabs = page.getByRole('group', { name: 'Analytics section' })
    const reporting = tabs.getByRole('button', { name: 'Reporting', exact: true })
    const auditTab = tabs.getByRole('button', { name: 'Audit trail', exact: true })
    const chart = page.getByRole('region', { name: 'Production trends' })
    const weekly = chart.getByRole('button', { name: 'Weekly', exact: true })
    const monthly = chart.getByRole('button', { name: 'Monthly', exact: true })
    const report = page.getByRole('table', { name: 'Landing pages', exact: true })
    const reviewPage = report.getByRole('button', { name: launch.name, exact: true })
    const filters = page.getByRole('button', { name: /^Filters\b/ })
    await reviewPage.waitFor()
    await assertFits(page, [projects, analytics, reporting, auditTab, weekly, monthly, filters, reviewPage])
    await assertTableFits(report)

    const weeklyPoints = chart.getByRole('list', { name: 'Last eight weeks', exact: true }).getByRole('button')
    assert.equal(await weeklyPoints.count(), 8)
    const chartSelection = chart.locator('.production-selection')
    await weeklyPoints.first().tap()
    await chartSelection.getByText('0 pages created', { exact: true }).waitFor()
    await monthly.press('Enter')
    assert.equal(await monthly.getAttribute('aria-pressed'), 'true')
    const monthlyPoints = chart.getByRole('list', { name: 'Last six months', exact: true }).getByRole('button')
    assert.equal(await monthlyPoints.count(), 6)
    await monthlyPoints.first().focus()
    await chartSelection.getByText('0 pages created', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await chartSelection.getByText(/[1-9]\d* pages? created/).waitFor()
    assert.equal(await monthlyPoints.first().evaluate((point) => point === document.activeElement), true)

    const projectFilter = page.getByRole('combobox', { name: 'Project', exact: true })
    const apply = page.getByRole('button', { name: 'Apply filters', exact: true })
    const exportButton = page.getByRole('button', { name: 'Export CSV', exact: true })
    assert.equal(await filters.getAttribute('aria-expanded'), 'false')
    await projectFilter.waitFor({ state: 'hidden' })
    await filters.press('Enter')
    await projectFilter.selectOption({ label: launch.name })
    await assertFits(page, [projectFilter, apply])
    await apply.tap()
    const archivedReportPage = report.getByRole('button', { name: completed.name, exact: true })
    await archivedReportPage.waitFor({ state: 'hidden' })
    await reviewPage.waitFor()
    await filters.tap()
    await projectFilter.waitFor({ state: 'hidden' })
    assert.equal(await page.getByRole('button', { name: /Filters.*1 active/ }).count(), 1)
    const reviewCsv = await readExport(page, exportButton, 'review-report.csv')
    assert.ok(reviewCsv.includes(launch.name))
    assert.ok(!reviewCsv.includes(completed.name))

    await auditTab.tap()
    assert.equal(await auditTab.getAttribute('aria-pressed'), 'true')
    const audit = page.getByRole('table', { name: 'Audit events', exact: true })
    const archived = audit.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'page_archived', exact: true }) })
    const activations = audit.getByRole('rowheader', { name: 'version.activated', exact: true })
    await archived.waitFor()
    assert.ok(await activations.count() > 0)
    await assertTableFits(audit)
    await filters.tap()
    const actionFilter = page.getByRole('combobox', { name: 'Action', exact: true })
    await actionFilter.selectOption({ label: 'page_archived' })
    await apply.tap()
    await activations.first().waitFor({ state: 'hidden' })
    await archived.waitFor()
    const details = archived.getByText('Event details', { exact: true })
    await details.press('Enter')
    await archived.getByText(new RegExp(reason)).waitFor()
    await assertFits(page, [archived.getByRole('button', { name: completed.name, exact: true }), details, exportButton])
    await assertTableFits(audit)
    const auditCsv = await readExport(page, exportButton, 'review-audit.csv')
    assert.ok(auditCsv.includes('page_archived'))
    assert.ok(auditCsv.includes(reason))
    assert.ok(!auditCsv.includes('version.activated'))

    await page.setViewportSize({ width: 667, height: 375 })
    await assertFits(page, [reporting, auditTab, filters, details])
    await assertTableFits(audit)
    await page.setViewportSize({ width: 393, height: 852 })
    await reporting.tap()
    await assertFits(page, [filters, exportButton])
    await reviewPage.tap()
    await page.getByRole('main', { name: launch.name, exact: true }).waitFor()
    assert.equal(new URL(page.url()).pathname, '/review/' + launch.id)
    await page.getByRole('button', { name: 'Back to projects', exact: true }).tap()
    await page.getByRole('heading', { name: 'Projects', exact: true }).waitFor()

    const desktop = await browser.newPage({ viewport: { width: 1280, height: 900 }, storageState: await phone.storageState() })
    await desktop.goto(origin + '/analytics')
    await desktop.getByRole('combobox', { name: 'Project', exact: true }).waitFor()
    assert.equal(await desktop.getByRole('button', { name: /^Filters\b/ }).count(), 0)
    const desktopReport = desktop.getByRole('table', { name: 'Landing pages', exact: true })
    await desktopReport.waitFor()
    assert.deepEqual(await desktopReport.getByRole('columnheader').allTextContents(),
      ['Page', 'Project', 'Status', 'Review due', 'Exceptions'])
    await desktop.getByRole('button', { name: 'Audit trail', exact: true }).click()
    await desktop.getByRole('combobox', { name: 'Action', exact: true }).waitFor()
    const desktopAudit = desktop.getByRole('table', { name: 'Audit events', exact: true })
    await desktopAudit.waitFor()
    assert.deepEqual(await desktopAudit.getByRole('columnheader').allTextContents(), ['When', 'Action', 'Actor', 'Page', 'Details'])
  })
})
