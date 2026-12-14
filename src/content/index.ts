import { normalizeOrigin } from '../shared/origin'
import { identifier } from '../shared/messages'
import { assertFields } from '../shared/validation'
import { collectSnapshot } from './dom-context'
import { Picker, type PickResult } from './picker'

function assertId(id: unknown): asserts id is string {
  if (!identifier(id)) throw new Error('Invalid request identifier.')
}

async function notify(type: 'DOC_READY' | 'DOC_GONE' | 'PICK_RESULT', payload: PickResult | Record<string, never>) {
  try {
    // getRandomValues is also available on ordinary non-secure HTTP pages.
    const requestId = crypto.getRandomValues(new Uint32Array(4)).join('-')
    await chrome.runtime.sendMessage({ v: 1, type, requestId, payload })
  } catch {
    // The extension or document may be unloading. Never retry against another document.
  }
}

function install() {
  const picker = new Picker(result => void notify('PICK_RESULT', result))
  let scan: AbortController | undefined
  const stop = () => {
    scan?.abort()
    picker.cancel()
  }

  async function handle(message: unknown) {
    assertFields(message, ['v', 'type', 'requestId', 'payload'])
    assertId(message.requestId)
    if (message.v !== 1) throw new Error('Unsupported request version.')
    const { type, payload } = message
    if (type === 'STOP') {
      assertFields(payload, [])
      stop()
      return null
    }
    const origin = normalizeOrigin(location.href)
    switch (type) {
      case 'PING':
        assertFields(payload, [])
        return { origin }
      case 'DOM_CONTEXT': {
        assertFields(payload, ['documentId'])
        assertId(payload.documentId)
        scan?.abort()
        const controller = new AbortController()
        scan = controller
        try {
          return await collectSnapshot(payload.documentId, controller.signal, picker.lastSelected)
        } finally {
          if (scan === controller) scan = undefined
        }
      }
      case 'PICK_START':
      case 'PICK_CANCEL':
        assertFields(payload, ['sessionId'])
        assertId(payload.sessionId)
        if (type === 'PICK_START') picker.start(payload.sessionId)
        else picker.cancel(payload.sessionId)
        return null
      default:
        throw new Error('Unsupported content request.')
    }
  }

  chrome.runtime.onMessage.addListener((message: unknown, sender, respond) => {
    if (sender.id !== chrome.runtime.id || sender.tab ||
        (sender.url && sender.url !== chrome.runtime.getURL('background.js'))) return false
    void handle(message).then(
      data => respond({ ok: true, data }),
      () => respond({ ok: false, error: {
        code: 'CONTENT', message: 'Page request failed or was cancelled. Refresh the page and retry.',
      } }),
    )
    return true
  })

  window.addEventListener('pagehide', event => {
    stop()
    if (event.isTrusted && !event.persisted) void notify('DOC_GONE', {})
  })
  window.addEventListener('pageshow', event => {
    if (event.persisted) void notify('DOC_READY', {})
  })
  void notify('DOC_READY', {})
}

// Dynamic registration and executeScript may race. This marker is isolated
// from page scripts and belongs to this extension's document context only.
const world = globalThis as typeof globalThis & { cssStudioInstalled?: boolean }
if (window === window.top && !world.cssStudioInstalled) {
  world.cssStudioInstalled = true
  install()
}
