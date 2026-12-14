import { expect, type Page } from '@playwright/test'
import { activeSite, css, outline, rule, setCss, test } from './harness'

async function fitsPanel(panel: Page) {
  await expect.poll(() => panel.evaluate(() => {
    const root = document.documentElement
    const controls = document.querySelectorAll<HTMLElement>(
      'header button, .tools button, .tools label, .strip button, .savebar button, footer button, dialog[open] :is(button,select)',
    )
    return root.scrollWidth <= root.clientWidth && [...controls].every(item => {
      const bounds = item.getBoundingClientRect()
      return bounds.left >= 0 && bounds.right <= root.clientWidth
    })
  })).toBe(true)
}

test('settings survive a reload and the keyboard controls work in a 280px panel', async ({ studio, sites }) => {
  const tab = await studio.context.newPage()
  await tab.goto(sites.a)
  const panel = await studio.openPanel(tab)
  await panel.setViewportSize({ width: 280, height: 680 })
  await activeSite(panel, sites.a)
  await fitsPanel(panel)
  await panel.locator('#settings').focus()
  await panel.keyboard.press('Enter')
  const dialog = panel.locator('#preferences')
  await expect(dialog).toBeVisible()
  await fitsPanel(panel)
  await panel.locator('#theme').selectOption('dark')
  await panel.locator('#font').selectOption('18')
  await panel.locator('#wrap').uncheck()
  await panel.locator('#preview-setting').uncheck()
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect.poll(() => panel.evaluate(async () => (await chrome.storage.local.get('settings')).settings))
    .toMatchObject({ theme: 'dark', fontSize: 18, wordWrap: false, livePreview: false, autoSaveCss: false })
  await panel.reload()
  await activeSite(panel, sites.a)
  await expect(panel.locator('html')).toHaveCSS('color-scheme', 'dark')
  await expect(panel.locator('#live')).not.toBeChecked()
  await panel.locator('#settings').click()
  await expect(panel.locator('#font')).toHaveValue('18')
  await expect(panel.locator('#wrap')).not.toBeChecked()
  await panel.keyboard.press('Escape')
  await expect(dialog).not.toBeVisible()

  // Invalid declarations should show markers without blocking a deliberate save.
  const code = css(3) + '\narticle { color: ; }'
  await setCss(panel, code)
  await expect(panel.locator('#diagnostics')).toContainText(/[1-9]\d* errors?/)
  await expect.poll(() => rule(panel, sites.a, 'draft')).toMatchObject({ css: code })
  await outline(tab, 0)
  await panel.keyboard.press('ControlOrMeta+s')
  await outline(tab, 3)
  await expect.poll(() => rule(panel, sites.a)).toMatchObject({ css: code })
  await fitsPanel(panel)
})

test('two panels preserve conflicting edits until explicit overwrite or reload', async ({ studio, sites }) => {
  const tab = await studio.context.newPage()
  await tab.goto(sites.a)
  const first = await studio.openPanel(tab)
  await activeSite(first, sites.a)
  const second = await studio.openPanel(tab)
  await activeSite(second, sites.a)
  await activeSite(first, sites.a)
  second.on('dialog', dialog => dialog.accept())
  for (const [draft, saved, choice] of [[4, 6, 'overwrite'], [8, 9, 'reload']] as const) {
    await setCss(second, css(draft))
    await expect.poll(() => rule(second, sites.a, 'draft')).toMatchObject({ css: css(draft) })
    await setCss(first, css(saved))
    await first.locator('#save').click()
    await expect.poll(() => rule(first, sites.a)).toMatchObject({ css: css(saved) })
    await expect(second.locator('#conflict')).toBeVisible()
    await expect(second.locator('#editor .view-lines')).toContainText(draft + 'px')
    await outline(tab, saved)
    await second.locator('#' + choice).click()
    await expect(second.locator('#conflict')).not.toBeVisible()
    const winner = choice === 'overwrite' ? draft : saved
    await expect.poll(() => rule(second, sites.a)).toMatchObject({ css: css(winner) })
    await expect(second.locator('#editor .view-lines')).toContainText(winner + 'px')
    await outline(tab, winner)
    // Reopen the other editor from the latest committed revision for the next round.
    await first.reload()
    await activeSite(first, sites.a)
    await expect(first.locator('#editor .view-lines')).toContainText(winner + 'px')
  }
})

test('external permission loss stops the picker and blocks access without deleting saved CSS', async ({ studio, sites }) => {
  const tab = await studio.context.newPage()
  await tab.goto(sites.a)
  const panel = await studio.openPanel(tab)
  await activeSite(panel, sites.a)
  await setCss(panel, css(5))
  await panel.locator('#save').click()
  await expect.poll(() => rule(panel, sites.a)).toMatchObject({ css: css(5) })
  await outline(tab, 5)
  await panel.locator('#pick').click()
  const overlay = tab.locator('html > div[aria-hidden=true]')
  await expect(overlay).toHaveCount(1)
  // Bypass the app's revoke flow to exercise the browser's onRemoved event.
  expect(await panel.evaluate(() => chrome.permissions.remove({ origins: ['http://localhost/*'] }))).toBe(true)
  await expect(panel.locator('#workspace')).not.toBeVisible()
  await expect(panel.locator('#blocked')).toBeVisible()
  await expect(panel.locator('#notice:visible, #blocked:visible').filter({ hasText: /reload/i }).first()).toBeVisible()
  await expect.poll(() => panel.evaluate(() => chrome.scripting.getRegisteredContentScripts())).toEqual([])
  await expect(overlay).toHaveCount(0)
  await tab.reload()
  await outline(tab, 0)
  expect(await rule(panel, sites.a)).toMatchObject({ css: css(5), enabled: true })
})
