import { expect } from '@playwright/test'
import { setCss, suggest, test } from './harness'

test('Monaco CSS worker runs offline with suggestions, hover, diagnostics and formatting', async ({ studio, sites }) => {
  const target = await studio.context.newPage()
  await target.goto(sites.a)
  await studio.context.setOffline(true)
  const panel = await studio.openPanel(target)
  await suggest(panel, 'body { back', 'background')
  await expect.poll(() => panel.workers().map(worker => worker.url())).toContainEqual(
    expect.stringMatching(new RegExp(`^chrome-extension://${studio.id}/assets/.*css.*worker.*\\.js$`, 'i')),
  )
  await panel.keyboard.press('Escape')
  await suggest(panel, 'body { display: fl', 'flex')
  await panel.keyboard.press('Escape')
  await setCss(panel, 'body { color: ; }')
  await expect(panel.locator('#diagnostics')).toContainText(/[1-9]\d* errors?/i)
  await setCss(panel, 'body{display:flex;color:red}')
  await panel.locator('#format').click()
  const formatted = panel.locator('.view-line').filter({ hasText: 'display: flex' })
  await expect(formatted).toBeVisible()
  await formatted.hover({ position: { x: 36, y: 8 } })
  await expect(panel.locator('.monaco-hover').filter({ hasText: /display|element/i }).first()).toBeVisible()
})
