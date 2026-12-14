import './styles.css'
import { registerAutocomplete } from './autocomplete'
import { connect, RemoteError } from './client'
import { createEditor } from './editor'
import { setupManager } from './manage'
import { settingsControls } from './settings'
import { setupTransfers } from './transfers'
import { button, byId, input, message, prepareUi, showState } from './ui'
import { errorMessage, same, type Application, type Context, type Notice } from '../shared/messages'
import { hostPattern } from '../shared/origin'
import type { DocumentTarget, DomSnapshot, SiteStyle } from '../shared/types'
import { assertCss } from '../shared/validation'

interface Binding {
  target: DocumentTarget
  style: SiteStyle | null
  revision: number
  conflict: boolean
  saving: boolean
  pending: boolean
  persisted: boolean
  picker?: string
  snapshot?: DomSnapshot
  scan: number
}
interface BufferCopy { css: string; revision: number }

prepareUi()
const report = (reason: unknown) => message(errorMessage(reason))
const studio = createEditor(byId('editor'), byId('diagnostics'), report)
const editor = studio.editor
const provider = registerAutocomplete(studio.monaco, () => active?.snapshot)
let active: Binding | undefined
let offer: Extract<Context, { state: 'grant' }> | undefined
let generation = 0
let sequence = 0
let windowId: number | undefined
let trackedTab: number | undefined
let previewTimer: number | undefined
let draftTimer: number | undefined
let commitTimer: number | undefined
let reconnectTimer: number | undefined
let replacing = false
let importing = false
let closing = false
let granting = false
const unsent = new Map<string, BufferCopy>()
let request = connect(notify, reconnect)

function run(work: Promise<unknown>, owner = active) {
  void work.catch(e => {
    if (owner !== active) return
    if (e instanceof RemoteError && e.code === 'CONFLICT' && owner) {
      void conflict(owner).catch(report)
    } else report(e)
  })
}

function clearTimers() {
  clearTimeout(previewTimer)
  clearTimeout(draftTimer)
  clearTimeout(commitTimer)
}
function text() { return editor.getValue() }
function dirty(b: Binding) { return text() !== (b.style?.css ?? '') }
function enabled(b: Binding) { return b.style?.enabled !== false }
function render(b: Binding) {
  if (active !== b) return
  const changed = dirty(b)
  const time = b.style ? new Date(b.style.updatedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''
  const state = b.saving ? 'Saving…' : b.conflict ? 'Conflict'
    : changed ? (b.persisted ? 'Draft changes · stored locally' : 'Draft changes')
    : b.style ? 'Saved ' + time + ' · r' + b.revision : 'New rule'
  byId('status').textContent = (enabled(b) ? '' : 'Disabled · ') + state
  input('enabled').disabled = !b.style || b.saving || b.conflict
  input('enabled').checked = enabled(b)
  byId('switch').title = b.style ? 'Enable saved CSS' : 'Save your first rule to use this switch.'
  byId('switch').querySelector('span')!.textContent = enabled(b) ? 'On' : 'Off'
  button('save').disabled = b.saving || b.conflict
  button('revert').disabled = b.saving || b.conflict || !changed
  byId('conflict').hidden = !b.conflict
  byId('revision').textContent = 'Latest revision ' + (b.style?.revision ?? 0) + '. Reload discards your draft. Overwrite replaces saved CSS with this draft.'
  button('overwrite').disabled = button('reload').disabled = b.saving
  button('pick').querySelector('span')!.textContent = b.picker ? 'Cancel' : 'Pick'
  button('pick').setAttribute('aria-label', b.picker ? 'Cancel picker' : 'Pick element')
  editor.updateOptions({ readOnly: b.saving })
}
function application(result: Application, action: string) {
  byId('applied').textContent = action + ' ' + result.count + (result.count === 1 ? ' tab' : ' tabs')
  if (result.failure) message('Saved locally. Some tabs could not be updated. ' + result.failure)
}
function replace(css: string) {
  replacing = true
  try { studio.replace(css) } finally { replacing = false }
}

async function persist(b: Binding, css: string) {
  const copy = { css, revision: b.revision }
  const { origin } = b.target
  unsent.set(origin, copy)
  assertCss(css)
  await request('SAVE_DRAFT', { target: b.target, ...copy })
  if (unsent.get(origin) === copy) unsent.delete(origin)
  if (active === b && text() === css && b.revision === copy.revision) {
    b.pending = false
    b.persisted = true
    render(b)
  }
}
function flush() {
  if (active?.pending) {
    const b = active
    void persist(b, text()).catch(e => {
      if (!closing) message('Could not store a draft for ' + b.target.origin + '. ' + errorMessage(e))
    })
  }
}
async function preview(b: Binding) {
  if (active !== b || b.conflict || !enabled(b)) return
  const css = text()
  const apply = settings.value.livePreview && dirty(b)
  if (apply) {
    assertCss(css)
    await request('PREVIEW', { target: b.target, revision: b.revision, sequence: ++sequence, css })
  } else await request('END_PREVIEW', { target: b.target })
  if (active === b && !b.picker && text() === css) byId('applied').textContent = apply ? 'Previewing in this tab' : ''
}
async function conflict(b: Binding) {
  if (active !== b) return
  clearTimers()
  b.conflict = true
  render(b)
  const latest = await request('LATEST', { target: b.target })
  if (active !== b) return
  b.style = latest.style
  // Saving in another panel may have removed the common draft. Keep a
  // recoverable copy tied to its original revision until the user decides.
  if (dirty(b)) unsent.set(b.target.origin, { css: text(), revision: b.revision })
  byId('applied').textContent = ''
  render(b)
}

async function save(b: Binding, overwrite = false) {
  if (active !== b || b.saving || (b.conflict && !overwrite)) return
  const css = text()
  assertCss(css)
  clearTimers()
  message('')
  b.saving = true
  render(b)
  try {
    const revision = overwrite ? b.style?.revision ?? 0 : b.revision
    const result = await request('SAVE', { target: b.target, revision, css })
    if (active !== b) return
    unsent.delete(b.target.origin)
    b.style = result.style
    b.revision = result.style.revision
    b.conflict = b.pending = b.persisted = false
    application(result.applied, enabled(b) && css ? 'Applied to' : 'Cleared on')
  } catch (e) {
    if (active === b && b.pending) run(persist(b, css))
    throw e
  } finally { b.saving = false; render(b) }
}
async function revert(b: Binding) {
  if (b.saving) return
  clearTimers()
  const revision = b.style?.revision ?? 0
  await request('REVERT', { target: b.target, revision })
  if (active !== b) return
  unsent.delete(b.target.origin)
  b.conflict = b.pending = b.persisted = false
  b.revision = revision
  replace(b.style?.css ?? '')
  byId('applied').textContent = ''
  render(b)
}
async function toggle(b: Binding, enabled: boolean) {
  clearTimers()
  b.saving = true
  render(b)
  try {
    if (b.pending) await persist(b, text())
    if (active !== b) return
    const result = await request('TOGGLE', { origin: b.target.origin, revision: b.revision, enabled })
    if (active !== b) return
    b.style = result.style
    b.revision = b.style.revision
    application(result.applied, enabled ? 'Applied to' : 'Cleared on')
  } finally { b.saving = false; render(b) }
}

async function refresh(b: Binding, manual = false) {
  const scan = ++b.scan
  const snapshot = await request('DOM_CONTEXT', { target: b.target })
  if (active !== b || b.scan !== scan || b.target.documentId !== snapshot.documentId) return
  b.snapshot = snapshot
  const detail = snapshot.truncated ? 'Page suggestions limited by scan budget' : 'Page suggestions refreshed'
  button('refresh').title = detail
  if (manual && !b.picker) byId('applied').textContent = detail
}

async function pick(b: Binding) {
  const target = b.target
  if (b.picker) {
    const sessionId = b.picker
    b.picker = undefined
    byId('applied').textContent = ''
    render(b)
    await request('PICK_CANCEL', { target, sessionId })
    return
  }
  b.picker = crypto.randomUUID()
  byId('applied').textContent = 'Click an element on the page · Esc to cancel'
  render(b)
  try { await request('PICK_START', { target, sessionId: b.picker }) }
  catch (e) {
    b.picker = undefined
    if (active === b) byId('applied').textContent = ''
    render(b)
    throw e
  }
}

function notify(event: Notice) {
  const b = active
  if (event.event === 'REFRESH') {
    if (!granting) void bind(event.warning)
  } else if (event.event === 'CHANGED' && b?.target.origin === event.origin) {
    if (dirty(b) || b.conflict) run(conflict(b))
    else void bind()
  } else if (event.event === 'PICK_RESULT' && b && same(b.target, event.target) && b.picker === event.result.sessionId) {
    b.picker = undefined
    render(b)
    const { error, selector, fragile } = event.result
    byId('applied').textContent = fragile ? 'Structural selector may change with the page.' : ''
    if (error) message(error)
    if (selector) { studio.insert(selector); run(refresh(b)) }
  }
}

function reconnect() {
  if (closing) return
  clearTimers()
  if (active?.pending) unsent.set(active.target.origin, { css: text(), revision: active.revision })
  if (active) active.pending = false
  editor.updateOptions({ readOnly: true })
  message('Reconnecting to the extension…')
  clearTimeout(reconnectTimer)
  reconnectTimer = window.setTimeout(() => {
    try {
      request = connect(notify, reconnect)
      void bind()
    } catch { message('Extension updated. Close and reopen the side panel.') }
  }, 250)
}

// Capture the active tab only at the start of a new binding. Every edit,
// preview, scan and picker result thereafter belongs to this exact document.
async function bind(warning = '', discard = false) {
  const epoch = ++generation
  clearTimers()
  if (!discard) flush()
  active = undefined
  offer = undefined
  studio.load()
  message(warning)
  showState('Connecting…', 'Loading', 'Connecting to this tab…')
  try {
    const [tab] = await chrome.tabs.query({ currentWindow: true, active: true })
    if (epoch !== generation) return
    if (tab?.id === undefined) throw new Error('No active tab in this window.')
    trackedTab = tab.id
    windowId = tab.windowId
    const [context, prefs] = await Promise.all([
      request('GET_CONTEXT', { tabId: tab.id, windowId: tab.windowId }), request('GET_SETTINGS', {}),
    ])
    if (epoch !== generation) return
    settings.render(prefs)
    if (context.state === 'unknown') {
      showState('Current tab', 'No site access', 'Open a website to edit CSS', 'Click the extension icon on this site so Chrome can share its address.')
    } else if (context.state === 'blocked') {
      showState('Restricted page', 'Blocked', 'CSS cannot be applied here', 'Open a regular HTTP or HTTPS page. Chrome pages, local files and the Web Store are protected.')
    } else if (context.state === 'grant') {
      if (context.pattern !== hostPattern(context.origin)) throw new Error('Invalid site permission.')
      offer = context
      showState(context.origin, 'Permission required', 'Allow access to this site?',
        'Read page selectors and apply your CSS on ' + context.pattern + ' across all ports. Rules stay separate for each port. Your edits stay on this device.', true)
    } else if (context.state === 'ready') {
      const { target, style, draft } = context
      const copy = unsent.get(target.origin)
      const revision = copy?.revision ?? draft?.baseRevision ?? style?.revision ?? 0
      const b: Binding = {
        target, style, revision, saving: false, pending: !!copy, persisted: !!draft && !copy,
        conflict: revision !== (style?.revision ?? 0), scan: 0,
      }
      showState(target.origin, 'Access granted')
      studio.load(target.origin, copy?.css ?? draft?.css ?? style?.css ?? '')
      active = b
      editor.layout()
      render(b)
      if (context.failure) message('Could not apply saved CSS. ' + context.failure)
      if (copy && !b.conflict) run(persist(b, copy.css))
      run(refresh(b))
    }
  } catch (e) {
    if (epoch === generation) showState('Current tab', 'Error', 'Unable to open this page', errorMessage(e))
  }
}

button('retry').onclick = () => void bind()
button('grant').onclick = () => {
  const site = offer
  if (!site || granting) return
  granting = button('grant').disabled = true
  // Chrome requires permissions.request in the originating click gesture.
  void chrome.permissions.request({ origins: [site.pattern] }).then(async granted => {
    if (site !== offer) return
    if (!granted) {
      byId('access').textContent = 'Permission denied'
      message('Access was not granted. You can try again.')
      return
    }
    try { await request('GRANT_SYNC', { origin: site.origin }) }
    catch (e) {
      if (site === offer) await bind(errorMessage(e))
      return
    }
    if (site === offer) await bind()
  }).catch(report).finally(() => { granting = button('grant').disabled = false })
}

const settings = settingsControls(studio.configure, (next, previous) => {
  const b = active
  if (!next.autoSaveCss) clearTimeout(commitTimer)
  if (next.autoSaveCss && !previous.autoSaveCss && b)
    byId('applied').textContent = 'New edits will save to all matching tabs after 1 second.'
  if (b && next.livePreview !== previous.livePreview) {
    clearTimeout(previewTimer)
    run(preview(b))
  }
  void request('SETTINGS', { settings: next }).catch(e => { settings.render(previous); report(e) })
})

editor.onDidChangeModelContent(() => {
  const b = active
  if (replacing || !b) return
  clearTimers()
  b.pending = true
  b.persisted = false
  render(b)
  if (!b.picker) byId('applied').textContent = ''
  try { assertCss(text()) } catch (e) { report(e); return }
  if (b.conflict) {
    unsent.set(b.target.origin, { css: text(), revision: b.revision })
    return
  }
  if (settings.value.livePreview && enabled(b))
    previewTimer = window.setTimeout(() => run(preview(b), b), 320)
  draftTimer = window.setTimeout(() => { if (active === b) run(persist(b, text()), b) }, 500)
  if (settings.value.autoSaveCss && !importing)
    commitTimer = window.setTimeout(() => run(save(b), b), 1000)
})
button('format').onclick = () => run(studio.format())
button('pick').onclick = () => { if (active) run(pick(active)) }
button('refresh').onclick = () => { if (active) run(refresh(active, true)) }
input('enabled').onchange = () => { if (active) run(toggle(active, input('enabled').checked)) }
button('save').onclick = () => { if (active) run(save(active)) }
button('revert').onclick = button('reload').onclick = () => { if (active) run(revert(active)) }
button('overwrite').onclick = () => { if (active) run(save(active, true)) }
for (const id of ['undo', 'redo', 'find']) {
  button(id).onclick = () => {
    editor.focus()
    editor.trigger('toolbar', id === 'find' ? 'actions.find' : id, null)
  }
}
window.addEventListener('keydown', event => {
  const b = active
  if (!b || document.querySelector('dialog[open]')) return
  if (event.key === 'Escape' && b.picker) {
    event.preventDefault()
    run(pick(b))
  }
  if (event.key.toLowerCase() === 's' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault()
    run(save(b))
  }
  if (event.ctrlKey && event.code === 'Space' && editor.hasTextFocus() &&
      (!b.snapshot || Date.now() - b.snapshot.collectedAt > 10_000)) {
    run(refresh(b).then(() => {
      if (active === b && editor.hasTextFocus()) editor.trigger('studio', 'editor.action.triggerSuggest', null)
    }), b)
  }
}, true)

setupTransfers({
  current() {
    return active ? {
      origin: active.target.origin, documentId: active.target.documentId, saved: active.style?.css ?? null, draft: text(),
    } : null
  },
  replaceDraft(css) {
    importing = true
    try { studio.replace(css) } finally { importing = false }
  },
  backup: () => request('BACKUP', {}),
  async restore(backup, mode, expected) {
    clearTimers()
    if (active?.pending) await persist(active, text())
    const result = await request('RESTORE', { backup, mode, expected })
    await bind(result.failure ?? '')
  },
  error: report,
})
setupManager({
  request: (type, payload) => request(type, payload),
  changed(origin, result) {
    if (active?.target.origin === origin) {
      unsent.delete(origin)
      void bind(result?.failure ?? '', true)
    }
  },
})
byId('manage').addEventListener('click', () => { clearTimers(); flush() }, true)
chrome.tabs.onActivated.addListener(info => {
  if (windowId === undefined || windowId === info.windowId) void bind()
})
chrome.tabs.onUpdated.addListener((id, change, tab) => {
  if (tab.active && id === trackedTab && (change.status === 'loading' || change.status === 'complete' || change.url))
    void bind()
})
chrome.windows.onFocusChanged.addListener(id => {
  if (windowId === id && !granting && !active) void bind()
})
window.addEventListener('pagehide', () => {
  closing = true
  clearTimers()
  clearTimeout(reconnectTimer)
  flush()
  provider.dispose()
  studio.dispose()
})
void bind()
