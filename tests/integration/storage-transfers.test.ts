// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../../src/shared/constants'
import type { Backup, SiteStyle } from '../../src/shared/types'
import { setupManager } from '../../src/sidepanel/manage'
import { setupTransfers } from '../../src/sidepanel/transfers'

const rule: SiteStyle = {
  schemaVersion: 1, origin: 'https://example.test', revision: 14, updatedAt: 12, css: '', enabled: true,
}
const site = { origin: rule.origin, documentId: 'original', draft: 'draft', saved: 'saved' }
const local: Backup = { schemaVersion: 1, settings: { ...DEFAULT_SETTINGS }, styles: [rule] }

function open(siteReady = true) {
  const api = {
    current: vi.fn(() => siteReady ? { ...site } : null),
    replaceDraft: vi.fn(),
    backup: vi.fn(async () => local),
    restore: vi.fn(async () => {}),
    error: vi.fn(),
  }
  setupTransfers(api)
  document.getElementById('import')!.click()
  return api
}

function upload(contents: string) {
  const input = document.getElementById('import-file')!
  Object.defineProperty(input, 'files', { configurable: true, value: [new File([contents], 'styles')] })
  input.dispatchEvent(new Event('change'))
}

const confirm = () => document.querySelector<HTMLButtonElement>('#confirm-import')!

beforeEach(() => {
  // jsdom has no native dialog presentation. Tests exercise binding and preview behavior.
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
    this.dispatchEvent(new Event('close'))
  }
  for (const id of ['import', 'export', 'manage']) {
    const button = document.createElement('button')
    button.id = id
    document.body.append(button)
  }
})

afterEach(() => {
  document.body.replaceChildren()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})

describe('import preview and approval', () => {
  it('only replaces the draft on confirmation and renders arbitrary CSS as text', async () => {
    const api = open()
    const css = '/* <img src=x> */\nbody{background:url(image.png)}'
    upload(css)
    await vi.waitFor(() => expect(confirm().disabled).toBe(false))
    expect(document.querySelector('img')).toBeNull()
    expect(document.querySelector('pre')?.textContent).toBe(css)
    expect(document.querySelectorAll('.warning')).toHaveLength(2)
    expect(api.replaceDraft).not.toHaveBeenCalled()
    confirm().click()
    expect(api.replaceDraft).toHaveBeenCalledWith(css)
  })

  it('rejects confirmation after same-origin navigation', async () => {
    const api = open()
    upload('body{}')
    await vi.waitFor(() => expect(confirm().disabled).toBe(false))
    api.current.mockReturnValue({ ...site, documentId: 'another' })
    confirm().click()
    await vi.waitFor(() => expect(document.querySelector('[role=alert]')?.textContent).toMatch(/changed/))
    expect(api.replaceDraft).not.toHaveBeenCalled()
  })

  it('supports backup restore without access and binds the reviewed revision list', async () => {
    const api = open(false)
    upload('[]')
    await vi.waitFor(() => expect(document.querySelector('[role=alert]')?.textContent).toBeTruthy())
    expect(confirm().disabled).toBe(true)
    upload(JSON.stringify({ ...local, styles: [] }))
    await vi.waitFor(() => expect(confirm().disabled).toBe(false))
    expect(document.querySelector('pre')?.textContent).toContain('Keep ' + rule.origin)
    const mode = document.querySelector<HTMLSelectElement>('#restore-mode')!
    mode.value = 'replace'
    mode.dispatchEvent(new Event('change'))
    expect(document.querySelector('pre')?.textContent).toContain('Remove ' + rule.origin)
    expect(api.restore).not.toHaveBeenCalled()
    confirm().click()
    expect(api.restore).toHaveBeenCalledWith(
      expect.objectContaining({ styles: [] }), 'replace', [{ origin: rule.origin, revision: rule.revision }])
  })
})

describe('site manager', () => {
  it('keeps delete and revoke separate and checks the chosen site revision', async () => {
    const request = vi.fn<Parameters<typeof setupManager>[0]['request']>()
    const changed = vi.fn()
    request.mockResolvedValueOnce([{ origin: rule.origin, style: rule, granted: true }])
      .mockResolvedValueOnce({ count: 2 })
      .mockResolvedValueOnce([{ origin: rule.origin, style: null, granted: true }])
    setupManager({ request, changed })
    document.getElementById('manage')!.click()
    const action = (label: string) => Array.from(
      document.querySelectorAll<HTMLButtonElement>('#site-list button')).find(el => el.textContent === label)
    await vi.waitFor(() => expect(action('Revoke')).toBeDefined())
    action('Revoke')!.click()
    expect(document.querySelector('#site-list .warning')?.textContent).toContain('every port')
    action('Cancel')!.click()
    action('Delete')!.click()
    expect(request).toHaveBeenCalledOnce()
    action('Delete rule')!.click()
    expect(request).toHaveBeenCalledWith('DELETE', { origin: rule.origin, revision: rule.revision })
    await vi.waitFor(() => expect(changed).toHaveBeenCalledWith(rule.origin, { count: 2 }))
    expect(action('Delete')).toBeUndefined()
    expect(action('Revoke')).toBeDefined()
  })
})
