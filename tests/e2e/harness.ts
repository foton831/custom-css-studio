import { chromium, expect, test as base, type Page, type TestInfo } from '@playwright/test'
import { cp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { serveSites } from '../fixtures/serve'

const release = resolve('dist')
const localPermission = 'http://localhost/*'

export async function launch(profile: string, extension = release, toolbar = false) {
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
      // Only CDP's extension action command needs this, in a disposable browser.
      ...(toolbar ? ['--enable-unsafe-extension-debugging'] : []),
    ],
  })
  const errors: string[] = []
  context.on('weberror', err => errors.push(err.error().message))
  context.on('console', message => {
    if (message.type() === 'error' || /content security policy|could not create web worker/i.test(message.text())) {
      errors.push(message.text())
    }
  })
  try {
    const worker = context.serviceWorkers()[0] ??
      await context.waitForEvent('serviceworker', { timeout: 10_000 })
    const id = new URL(worker.url()).hostname
    const panelUrl = `chrome-extension://${id}/sidepanel.html`
    async function openPanel(target: Page) {
      // Playwright cannot type in native sidebar chrome. Bind the real packaged
      // panel in a background tab while keeping the fixture as the active tab.
      const panel = await context.newPage()
      await target.bringToFront()
      await panel.goto(panelUrl)
      return panel
    }
    return { context, errors, worker, id, panelUrl, openPanel }
  } catch (error) {
    await context.close()
    throw error
  }
}

async function grantedProfile(info: TestInfo) {
  // Headless Chromium cannot confirm a native host permission dialog. Prime
  // *only* localhost in a new disposable profile, with no site open. Restore
  // the byte-for-byte production manifest before the actual browser test.
  const extension = info.outputPath('extension')
  const profile = info.outputPath('profile')
  await cp(release, extension, { recursive: true })
  const path = join(extension, 'manifest.json')
  const manifest = await readFile(path, 'utf8')
  await writeFile(path, JSON.stringify({ ...JSON.parse(manifest), host_permissions: [localPermission] }))
  const seed = await launch(profile, extension)
  await seed.context.close()
  await writeFile(path, manifest)
  return { extension, profile }
}

type Studio = Awaited<ReturnType<typeof launch>>

export const test = base.extend<{
  sites: Awaited<ReturnType<typeof serveSites>>
  studio: Studio & { extension: string; profile: string }
}>({
  sites: async ({}, use) => {
    const sites = await serveSites()
    try { await use(sites) } finally { sites.close() }
  },
  studio: async ({}, use, info) => {
    const paths = await grantedProfile(info)
    const studio = await launch(paths.profile, paths.extension)
    try {
      expect(await studio.worker.evaluate(() => chrome.runtime.getManifest().host_permissions)).toBeUndefined()
      expect(await studio.worker.evaluate(async () => (await chrome.permissions.getAll()).origins))
        .toEqual([localPermission])
      await use({ ...studio, ...paths })
      expect(studio.errors).toEqual([])
    } finally { await studio.context.close() }
  },
})

export async function setCss(panel: Page, css: string) {
  await panel.locator('#editor .monaco-editor').click({ position: { x: 80, y: 12 } })
  await panel.keyboard.press('ControlOrMeta+a')
  if (css) await panel.keyboard.insertText(css)
  else await panel.keyboard.press('Backspace')
}

export async function suggest(panel: Page, prefix: string, text: string) {
  await setCss(panel, prefix)
  await panel.keyboard.press('Control+Space')
  await expect(panel.locator('.suggest-widget.visible .label-name').filter({ hasText: text }).first()).toBeVisible()
}

export async function activeSite(panel: Page, origin: string) {
  await expect(panel.locator('#origin')).toHaveText(origin)
  await expect(panel.locator('#editor .monaco-editor')).toBeVisible()
}

export async function rule(panel: Page, origin: string, kind: 'style' | 'draft' = 'style') {
  return panel.evaluate(async key => (await chrome.storage.local.get(key))[key] ?? null, kind + ':' + origin)
}

export async function outline(tab: Page, width: number) {
  await expect(tab.locator('body')).toHaveCSS('outline-style', width ? 'solid' : 'none')
  await expect(tab.locator('body')).toHaveCSS('outline-width', width + 'px')
}

export function css(width: number) {
  return `body { outline: ${width}px solid tomato !important; }`
}
