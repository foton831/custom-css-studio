import { expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { parseBackup, stringifyBackup } from '../../src/storage/backup'
import { activeSite, css, outline, rule, test } from './harness'

async function download(panel: Page, format: 'saved' | 'draft' | 'json') {
  await panel.locator('#export').click()
  await panel.locator('#export-type').selectOption(format)
  const pending = panel.waitForEvent('download', { timeout: 8000 })
  await panel.locator('#confirm-export').click()
  const file = await pending
  return readFile(await file.path(), 'utf8')
}

test('import previews, CSS and JSON downloads, restore, delete and revoke', async ({ studio, sites }) => {
  const tab = await studio.context.newPage()
  await tab.goto(sites.a)
  const panel = await studio.openPanel(tab)
  await activeSite(panel, sites.a)
  const code = '/* Порт · 日本 */\n' + css(4)
  await panel.locator('#import').click()
  await panel.locator('#import-file').setInputFiles({
    name: 'large.css', mimeType: 'text/css', buffer: Buffer.alloc(256 * 1024 + 1),
  })
  await expect(panel.locator('dialog [role="alert"]')).toContainText('256 KiB')
  await expect(panel.locator('#confirm-import')).toBeDisabled()
  await panel.locator('#import-file').setInputFiles({
    name: 'site.css', mimeType: 'text/css', buffer: Buffer.from(code),
  })
  await expect(panel.getByLabel('CSS preview')).toHaveText(code)
  await outline(tab, 0)
  await panel.locator('#confirm-import').click()
  await outline(tab, 4)
  expect(await rule(panel, sites.a)).toBeNull()
  expect(await download(panel, 'draft')).toBe(code)
  await panel.locator('#save').click()
  await expect.poll(() => rule(panel, sites.a)).toMatchObject({ css: code, enabled: true })
  expect(await download(panel, 'saved')).toBe(code)
  const backup = parseBackup(await download(panel, 'json'))
  expect(backup.styles).toHaveLength(1)
  expect(backup.styles[0]).toMatchObject({ origin: sites.a, css: code })

  backup.styles.push({ ...backup.styles[0], origin: sites.otherHost })
  await panel.locator('#import').click()
  await panel.locator('#import-type').selectOption('json')
  await panel.locator('#import-file').setInputFiles({
    name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{'),
  })
  await expect(panel.locator('dialog [role="alert"]')).toContainText('valid JSON')
  await expect(panel.locator('#confirm-import')).toBeDisabled()
  await panel.locator('#import-file').setInputFiles({
    name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(stringifyBackup(backup)),
  })
  await panel.locator('#restore-mode').selectOption('replace')
  await expect(panel.getByLabel('Planned site changes')).toContainText('Add ' + sites.otherHost)
  await expect(panel.getByLabel('Planned site changes')).toContainText('Replace ' + sites.a)
  await panel.locator('#confirm-import').click()
  await outline(tab, 0)
  expect(await rule(panel, sites.otherHost)).toMatchObject({ enabled: false })
  expect(await rule(panel, sites.a)).toMatchObject({ enabled: false })
  expect((await panel.evaluate(() => chrome.permissions.getAll())).origins).toEqual(['http://localhost/*'])

  await panel.locator('#manage').click()
  const other = panel.locator(`#site-list [data-origin="${sites.otherHost}"]`)
  await expect(other.getByRole('button', { name: 'Enable' })).toBeDisabled()
  await other.getByRole('button', { name: 'Delete' }).click()
  expect(await rule(panel, sites.otherHost)).not.toBeNull()
  await other.locator('#confirm-delete').click()
  await expect(other).toHaveCount(0)
  expect(await rule(panel, sites.otherHost)).toBeNull()
  const current = panel.locator(`#site-list [data-origin="${sites.a}"]`)
  await current.getByRole('button', { name: 'Enable' }).click()
  await outline(tab, 4)
  await current.getByRole('button', { name: 'Revoke' }).click()
  await current.locator('#confirm-revoke').click()
  await outline(tab, 0)
  await expect.poll(async () => (await panel.evaluate(() => chrome.permissions.getAll())).origins).toEqual([])
  await expect.poll(() => panel.evaluate(() => chrome.scripting.getRegisteredContentScripts())).toEqual([])
  expect(await rule(panel, sites.a)).toMatchObject({ css: code, enabled: true })
})
