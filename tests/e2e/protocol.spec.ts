import { expect, type Page } from '@playwright/test'
import type { Command, Input, Output } from '../../src/shared/messages'
import { css, outline, test } from './harness'

// Keep two independent ports open to issue requests the UI normally prevents,
// e.g. submitting the previous document's target after a same-origin reload.
async function connect(panel: Page) {
  const port = await panel.evaluateHandle(() => chrome.runtime.connect({ name: 'studio.v1' }))
  return async <T extends Command>(type: T, payload: Input<T>) => {
    return port.evaluate((connection, command) => new Promise<{
      ok: boolean
      data: Output<T>
      error?: { code: string }
    }>((resolve, reject) => {
      const requestId = crypto.randomUUID()
      function stop() {
        connection.onMessage.removeListener(hear)
        connection.onDisconnect.removeListener(disconnected)
      }
      function disconnected() {
        stop()
        reject(new Error('Studio connection closed'))
      }
      function hear(reply: { requestId: string; ok: boolean; data: Output<T> }) {
        if (reply.requestId !== requestId) return
        stop()
        resolve(reply)
      }
      connection.onDisconnect.addListener(disconnected)
      connection.onMessage.addListener(hear)
      connection.postMessage({ ...command, v: 1, requestId })
    }), { type, payload })
  }
}

test('real ports isolate preview owners and reject stale sequences, revisions and documents', async ({ studio, sites }) => {
  const tab = await studio.context.newPage()
  await tab.goto(sites.a)
  const panel = await studio.openPanel(tab)
  const one = await connect(panel)
  const two = await connect(panel)
  const binding = await panel.evaluate(async () => {
    const [active] = await chrome.tabs.query({ currentWindow: true, active: true })
    if (!active.id) throw new Error('No active tab')
    return { tabId: active.id, windowId: active.windowId }
  })
  const first = await one('GET_CONTEXT', binding)
  expect(first).toMatchObject({ ok: true, data: { state: 'ready' } })
  if (first.data.state !== 'ready') throw new Error('No document to test')
  const { target } = first.data
  expect(await two('GET_CONTEXT', binding)).toMatchObject({ ok: true, data: { target } })
  const change = { target, revision: 0 }

  expect(await one('PREVIEW', { ...change, sequence: 2, css: css(4) })).toMatchObject({ ok: true })
  await outline(tab, 4)
  expect(await one('PREVIEW', { ...change, sequence: 1, css: css(8) })).toMatchObject({ ok: false })
  await outline(tab, 4)
  expect(await two('PREVIEW', { ...change, sequence: 1, css: css(6) })).toMatchObject({ ok: true })
  expect(await one('END_PREVIEW', { target })).toMatchObject({ ok: true })
  await outline(tab, 6)
  const committed = await two('SAVE', { ...change, css: css(7) })
  expect(committed).toMatchObject({ ok: true, data: { applied: { count: 1 } } })
  expect(await one('SAVE', { ...change, css: css(2) })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } })
  await outline(tab, 7)
  await tab.reload()
  await outline(tab, 7)
  const stale = { target, revision: committed.data.style.revision, css: css(10) }
  expect(await two('PREVIEW', { ...stale, sequence: 2 })).toMatchObject({ ok: false })
  expect(await two('SAVE', stale)).toMatchObject({ ok: false })
  await outline(tab, 7)
})
