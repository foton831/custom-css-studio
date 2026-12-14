import { expect } from '@playwright/test'
import { launch, test } from './harness'

test('toolbar action opens a real side panel without a persistent host grant', async ({ sites }, info) => {
  const { context, errors, worker, id, panelUrl, openPanel } = await launch(info.outputPath('profile'), undefined, true)
  try {
    const browser = context.browser()
    if (!browser) throw new Error('Persistent browser missing')
    console.log('Chrome for Testing', browser.version())
    const tab = await context.newPage()
    await tab.goto(sites.a)
    const session = await browser.newBrowserCDPSession()
    const { targetInfos } = await session.send('Target.getTargets', { filter: [{ type: 'tab' }] })
    const target = targetInfos.find(item => item.url === sites.a + '/')
    if (!target) throw new Error('Fixture tab missing')
    await session.send('Extensions.triggerAction', { id, targetId: target.targetId })
    await expect.poll(() => worker.evaluate(async () =>
      (await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.SIDE_PANEL] }))
        .map(context => context.documentUrl))).toContain(panelUrl)
    const result = await worker.evaluate(async () => ({
      active: (await chrome.tabs.query({ active: true }))[0]?.url,
      origins: (await chrome.permissions.getAll()).origins,
      registered: await chrome.scripting.getRegisteredContentScripts(),
    }))
    expect(result).toEqual({ active: sites.a + '/', origins: [], registered: [] })
    const panel = await openPanel(tab)
    await expect(panel.locator('#origin')).toHaveText(sites.a)
    await expect(panel.locator('#grant')).toBeVisible()
    await expect(panel.locator('#workspace')).not.toBeVisible()
    expect(await panel.evaluate(async () => (await chrome.permissions.getAll()).origins)).toEqual([])
    expect(errors).toEqual([])
  } finally { await context.close() }
})
