import { errorMessage, identifier, parseRequest, record, type Pick } from '../shared/messages'
import { normalizeOrigin } from '../shared/origin'
import { assertFields } from '../shared/validation'
import { ConflictError } from '../storage/repository'
import { Controller, type Panel } from './controller'
import { Serial } from './style-engine'
import { validate } from './registry'

const controller = new Controller()
const queue = new Serial()
function transaction<T>(work: () => Promise<T>) {
  return queue.run(async () => { await controller.init(); return work() })
}
function failure(e: unknown) {
  return { ok: false, error: {
    code: e instanceof ConflictError ? e.code : 'FAILED', message: errorMessage(e),
  } }
}

function listen(port: chrome.runtime.Port) {
  if (port.name !== 'studio.v1' || port.sender?.id !== chrome.runtime.id ||
      port.sender.url !== chrome.runtime.getURL('sidepanel.html')) {
    port.disconnect()
    return
  }
  function send(data: unknown) {
    try { port.postMessage(data) } catch { /* Disconnected during an asynchronous operation. */ }
  }
  const panel: Panel = { id: crypto.randomUUID(), sequence: 0, send }
  controller.panels.add(panel)
  port.onDisconnect.addListener(() => {
    controller.panels.delete(panel)
    void transaction(() => controller.release(panel)).catch(() => undefined)
  })
  port.onMessage.addListener((value: unknown) => {
    const requestId = record(value) && identifier(value.requestId) ? value.requestId : ''
    try {
      const request = parseRequest(value)
      if (request.type === 'PREVIEW') {
        if (request.payload.sequence <= panel.sequence) throw new Error('Outdated preview.')
        panel.sequence = request.payload.sequence
      }
      const result = transaction(() => controller.route(panel, request))
      void result.then(data => send({ requestId, ok: true, data }), e => send({ requestId, ...failure(e) }))
    } catch (e) { send({ requestId, ...failure(e) }) }
  })
}

function pickResult(value: unknown): Pick {
  if (!record(value) || !identifier(value.sessionId)) throw new Error('Invalid picker result.')
  const { selector, fragile, error } = value
  const result: Pick = { sessionId: value.sessionId }
  if (typeof selector === 'string') {
    if (!selector.length || selector.length > 2048 || /[\p{Cc}]/u.test(selector))
      throw new Error('Invalid selector.')
    result.selector = selector
    result.fragile = fragile === true
  }
  if (typeof error === 'string') result.error = error.slice(0, 256)
  return result
}

async function fromDocument(value: unknown, sender: chrome.runtime.MessageSender) {
  assertFields(value, ['v', 'requestId', 'type', 'payload'])
  if (value.v !== 1 || !identifier(value.requestId) || sender.id !== chrome.runtime.id ||
      sender.frameId !== 0 || !sender.documentId || !sender.url || sender.tab?.id === undefined)
    throw new Error('Invalid sender.')
  const target = { tabId: sender.tab.id, documentId: sender.documentId, origin: normalizeOrigin(sender.url) }
  if (sender.origin && sender.origin !== target.origin) throw new Error('Origin mismatch.')
  if (value.type === 'DOC_GONE') {
    assertFields(value.payload, [])
    await controller.departing(target)
    return null
  }
  if (sender.documentLifecycle && sender.documentLifecycle !== 'active') throw new Error('Inactive document.')
  if (value.type === 'DOC_READY') {
    assertFields(value.payload, [])
    await controller.reconcile(target)
  } else if (value.type === 'PICK_RESULT') {
    await validate(target)
    controller.picked(target, pickResult(value.payload))
  } else throw new Error('Unsupported request.')
  return null
}

function notifyFailure(e: unknown) {
  controller.broadcast({ event: 'REFRESH', warning: errorMessage(e) })
}

export function register() {
  chrome.action.onClicked.addListener(tab => {
    void chrome.sidePanel.open({ windowId: tab.windowId }).then(
      () => controller.broadcast({ event: 'REFRESH' }),
      () => console.error('Could not open the side panel.'),
    )
  })
  chrome.runtime.onConnect.addListener(listen)
  chrome.runtime.onMessage.addListener((value: unknown, sender, respond) => {
    void transaction(() => fromDocument(value, sender)).then(
      data => respond({ ok: true, data }), e => respond(failure(e)),
    )
    return true
  })
  for (const event of [chrome.runtime.onInstalled, chrome.runtime.onStartup]) {
    event.addListener(() => {
      void transaction(() => controller.apply()).catch(notifyFailure)
    })
  }
  chrome.tabs.onRemoved.addListener(id => {
    void transaction(() => controller.forget(id)).catch(notifyFailure)
  })
  chrome.permissions.onAdded.addListener(() => {
    void transaction(() => controller.permissionsChanged(false)).catch(notifyFailure)
  })
  chrome.permissions.onRemoved.addListener(() => {
    void transaction(() => controller.permissionsChanged(true)).catch(notifyFailure)
  })
}
