import assert from 'node:assert/strict'
import { test } from 'node:test'
import { credentials, withBrowserServer } from './browser-server.mjs'

async function assertNoHorizontalScroll(page) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
}

async function assertTouchTargets(page, controls) {
  for (const control of controls) {
    const bounds = await control.boundingBox()
    assert.ok(bounds, `${control} is visible`)
    assert.ok(bounds.width >= 44 && bounds.height >= 44, `${control} has a 44px touch target`)
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= page.viewportSize().width, `${control} fits the screen`)
  }
}

test('project controls and page actions work on phones while desktop retains the table', { timeout: 60_000 }, async () => {
  await withBrowserServer(async ({ browser, origin }) => {
    const phone = await browser.newContext({ viewport: { width: 320, height: 712 }, isMobile: true, hasTouch: true })
    const page = await phone.newPage()
    page.setDefaultTimeout(10_000)
    await page.goto(origin)
    await page.getByLabel('Email', { exact: true }).fill(credentials.email)
    await page.getByLabel('Password', { exact: true }).fill(credentials.password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).tap()
    await page.getByRole('heading', { name: 'No projects yet', exact: true }).waitFor()
    await assertNoHorizontalScroll(page)

    async function createProject(name, portfolioId) {
      const result = await page.evaluate(async (data) => {
        const response = await fetch('/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data) })
        return { status: response.status, data: await response.json() }
      }, { previewId: 'fixture-page', name, portfolioId })
      assert.equal(result.status, 201, JSON.stringify(result.data))
      return result.data.project
    }

    const launch = await createProject('Spring launch')
    const registration = await createProject('SpringLaunchRegistrationAndConfirmationPage', launch.portfolioId)
    await createProject('Membership campaign')
    await page.reload()

    const nav = page.getByRole('navigation', { name: 'Workspace' })
    const projects = nav.getByRole('button', { name: 'Projects', exact: true })
    const analytics = nav.getByRole('button', { name: 'Analytics', exact: true })
    const search = page.getByRole('searchbox', { name: 'Search projects', exact: true })
    const newProject = page.getByRole('button', { name: 'New project', exact: true })
    const shareProjects = page.getByRole('button', { name: 'Share multiple projects', exact: true })
    const projectSelect = page.getByRole('combobox', { name: 'Project', exact: true })
    const filters = page.getByRole('button', { name: /^Filters\b/ })
    const reviewFilters = page.getByRole('group', { name: 'Filter projects by review status' })
    const archiveFilter = page.getByRole('combobox', { name: 'Filter landing pages by archive status', exact: true })
    const sharingFilter = page.getByRole('combobox', { name: 'Filter projects by sharing', exact: true })
    const launchGroup = page.getByRole('region', { name: 'Spring launch', exact: true })
    const membershipGroup = page.getByRole('region', { name: 'Membership campaign', exact: true })
    const pageName = page.getByRole('button', { name: `Open ${registration.name} review`, exact: true })
    const registrationRow = launchGroup.getByRole('row').filter({ has: pageName })
    const openPage = registrationRow.getByRole('button', { name: `Open Page for ${registration.name}`, exact: true })
    const sharePage = registrationRow.getByRole('button', { name: `Share ${registration.name}`, exact: true })
    const actions = registrationRow.getByLabel(`Project actions for ${registration.name}`, { exact: true })

    await launchGroup.waitFor()
    assert.equal(await projects.getAttribute('aria-current'), 'page')
    assert.equal(await filters.getAttribute('aria-expanded'), 'false')
    await reviewFilters.waitFor({ state: 'hidden' })
    await registrationRow.getByText('Awaiting Review', { exact: true }).waitFor()
    await registrationRow.getByText('Private', { exact: true }).waitFor()
    await assertNoHorizontalScroll(page)
    await assertTouchTargets(page, [projects, analytics, search, newProject, shareProjects, projectSelect, filters,
      pageName, openPage, sharePage, actions])

    await filters.press('Enter')
    assert.equal(await filters.getAttribute('aria-expanded'), 'true')
    await reviewFilters.waitFor()
    await assertTouchTargets(page, [archiveFilter, sharingFilter, reviewFilters.getByRole('button', { name: /^Changes Requested/ })])
    await assertNoHorizontalScroll(page)
    await sharingFilter.selectOption('shared')
    await page.getByRole('heading', { name: 'No matching projects', exact: true }).waitFor()
    await filters.tap()
    await reviewFilters.waitFor({ state: 'hidden' })
    await page.getByRole('heading', { name: 'No matching projects', exact: true }).waitFor()
    await filters.tap()
    assert.equal(await sharingFilter.inputValue(), 'shared')
    await sharingFilter.selectOption('all')
    await filters.tap()

    await search.fill('RegistrationAndConfirmation')
    await launchGroup.getByText('1 of 2 landing pages', { exact: true }).waitFor()
    await membershipGroup.waitFor({ state: 'hidden' })
    await search.fill('')
    await projectSelect.selectOption({ label: 'Spring launch' })
    await membershipGroup.waitFor({ state: 'hidden' })
    const addPage = page.getByRole('button', { name: 'Add landing page', exact: true })
    const settings = page.getByRole('button', { name: 'Project settings', exact: true })
    await assertTouchTargets(page, [addPage, settings])
    await assertNoHorizontalScroll(page)
    await addPage.tap()
    const addDialog = page.getByRole('dialog', { name: 'Add landing page', exact: true })
    await addDialog.getByRole('button', { name: 'Cancel', exact: true }).tap()
    await addDialog.waitFor({ state: 'hidden' })

    await actions.press('Enter')
    const rename = launchGroup.getByRole('button', { name: 'Rename landing page', exact: true })
    await rename.waitFor()
    await assertTouchTargets(page, [rename])
    await assertNoHorizontalScroll(page)
    await page.keyboard.press('Escape')
    await rename.waitFor({ state: 'hidden' })
    assert.equal(await actions.evaluate((trigger) => trigger === document.activeElement), true)

    await sharePage.tap()
    const shareDialog = page.getByRole('dialog', { name: 'Share review', exact: true })
    await shareDialog.getByRole('button', { name: 'Close dialog', exact: true }).tap()
    await shareDialog.waitFor({ state: 'hidden' })
    await shareProjects.tap()
    const clientProjectsDialog = page.getByRole('dialog', { name: 'Share multiple projects', exact: true })
    await clientProjectsDialog.getByLabel('Spring launch', { exact: true }).waitFor()
    await clientProjectsDialog.getByRole('button', { name: 'Close dialog', exact: true }).tap()
    await clientProjectsDialog.waitFor({ state: 'hidden' })

    await page.setViewportSize({ width: 667, height: 375 })
    await assertNoHorizontalScroll(page)
    await assertTouchTargets(page, [filters, pageName, openPage, sharePage, actions])

    await page.setViewportSize({ width: 393, height: 852 })
    await assertNoHorizontalScroll(page)
    await openPage.tap()
    await page.getByRole('main', { name: registration.name, exact: true }).waitFor()
    assert.equal(new URL(page.url()).pathname, '/review/' + registration.id)
    await page.getByRole('button', { name: 'Back to projects', exact: true }).tap()
    await projects.waitFor()
    await analytics.tap()
    await page.getByRole('region', { name: 'Workspace overview' }).waitFor()
    assert.equal(await analytics.getAttribute('aria-current'), 'page')
    await projects.tap()
    await launchGroup.waitFor()

    const desktop = await browser.newPage({ viewport: { width: 1280, height: 900 }, storageState: await phone.storageState() })
    await desktop.goto(origin)
    const desktopTable = desktop.getByRole('table', { name: 'Landing pages for Spring launch', exact: true })
    await desktopTable.waitFor()
    assert.deepEqual(await desktopTable.getByRole('columnheader').allTextContents(),
      ['Landing page', 'Review status', 'Sharing', 'Open comments', 'Created', 'Actions'])
    assert.equal(await desktop.getByRole('button', { name: /^Filters\b/ }).count(), 0)
    await desktop.getByRole('group', { name: 'Filter projects by review status' }).waitFor()
    await assertNoHorizontalScroll(desktop)
  })
})
