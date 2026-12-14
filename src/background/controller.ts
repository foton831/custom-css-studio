import type { Application, Context, ManagedSite, Notice, Output, Pick, Request } from '../shared/messages'
import { errorMessage, same } from '../shared/messages'
import { hostPattern, normalizeOrigin } from '../shared/origin'
import type { DocumentTarget } from '../shared/types'
import { ConflictError, Repository } from '../storage/repository'
import { isDomSnapshot } from '../content/dom-data'
import { allowed, connectDocument, content, pageOrigin, patterns, requireGrant, syncRegistry, validate } from './registry'
import { StyleEngine } from './style-engine'

const commitPending = 'commitPending'

export interface Panel {
  id: string
  target?: DocumentTarget
  offered?: string
  picker?: string
  sequence: number
  send: (notice: Notice) => void
}

export class Controller {
  readonly panels = new Set<Panel>()
  private readonly repo = new Repository()
  private readonly engine = new StyleEngine()
  private ready = false
  private unregistered = new Set<string>()

  async init() {
    if (this.ready) return
    await this.repo.init()
    await chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
    this.unregistered = await syncRegistry()
    // A worker can stop without receiving Port.onDisconnect. Resolve any
    // interrupted transaction or orphan preview on the next wake-up.
    if ((await chrome.storage.session.get(commitPending))[commitPending] === true) {
      // The local write may have succeeded before even the first document
      // journal was created. Re-read committed data for every eligible tab.
      const applied = await this.apply()
      if (!applied.failure) await chrome.storage.session.remove(commitPending)
    } else {
      for (const layer of await this.engine.layers()) {
        if (!layer.owner && !layer.pending) continue
        await this.reconcile(layer.target).catch(() => undefined)
      }
    }
    this.ready = true
  }

  broadcast(notice: Notice, except?: Panel) {
    for (const panel of this.panels) if (panel !== except) panel.send(notice)
  }

  async release(panel: Panel) {
    const target = panel.target
    const picker = panel.picker
    panel.picker = undefined
    panel.target = undefined
    panel.offered = undefined
    if (!target) return
    if (picker) await content(target, 'PICK_CANCEL', { sessionId: picker }).catch(() => undefined)
    const { style } = await this.repo.get(target.origin)
    await this.engine.replace(target, style, { end: panel.id })
  }

  private async context(panel: Panel, tabId: number, windowId: number): Promise<Context> {
    await this.release(panel).catch(() => undefined) // navigation can destroy the previous document
    const tab = await chrome.tabs.get(tabId)
    if (!tab.active || tab.windowId !== windowId) throw new Error('Active tab changed. Retry.')
    if (!tab.url) return { state: 'unknown' }
    const origin = pageOrigin(tab.url)
    if (!origin) return { state: 'blocked' }
    if (!await allowed(origin)) {
      panel.offered = origin
      return { state: 'grant', origin, pattern: hostPattern(origin) }
    }
    if (this.unregistered.has(hostPattern(origin))) await this.registerSite(origin)
    const target = await connectDocument(tabId, origin)
    await validate(target, true)
    const data = await this.repo.get(origin)
    panel.target = target
    let failure: string | undefined
    try { await this.reconcile(target) } catch (e) { failure = errorMessage(e) }
    return { state: 'ready', target, ...data, failure }
  }

  async reconcile(target: DocumentTarget) {
    await validate(target)
    const { style } = await this.repo.get(target.origin)
    await this.engine.replace(target, style, {
      preserve: owner => [...this.panels].some(p => p.id === owner && same(p.target, target)),
    })
  }
  async forget(tabId: number) { await this.engine.forget(tabId) }
  // Another document in the same tab can still hold an injected stylesheet
  // in the back-forward cache. Retire only a known departing document.
  async departing(target: DocumentTarget) { await this.engine.forgetDocument(target) }

  // This is the only fan-out path. It reads committed data, never draft CSS.
  async apply(origins?: Set<string>): Promise<Application> {
    const result: Application = { count: 0 }
    try {
      const tabs = await chrome.tabs.query({})
      await Promise.all(tabs.map(async tab => {
        const origin = pageOrigin(tab.url)
        if (!origin || tab.id === undefined || tab.discarded || (origins && !origins.has(origin))) return
        try {
          if (!await allowed(origin)) return
          const t = await connectDocument(tab.id, origin)
          const { style } = await this.repo.get(origin)
          await this.engine.replace(t, style, { force: true })
          result.count++
        } catch (e) { result.failure = errorMessage(e) }
      }))
    } catch (e) { result.failure = errorMessage(e) }
    return result
  }

  async permissionsChanged(removed: boolean) {
    this.unregistered = await syncRegistry()
    if (removed) {
      for (const panel of this.panels) {
        const t = panel.target
        if (t && !await allowed(t.origin)) {
          await content(t, 'STOP').catch(() => undefined)
          panel.target = undefined
          panel.picker = undefined
        }
      }
    }
    this.broadcast({ event: 'REFRESH', warning: removed
      ? 'Access changed. Reload affected tabs if a previous style remains.' : undefined })
  }

  private async registerSite(origin: string) {
    this.unregistered = await syncRegistry()
    if (this.unregistered.has(hostPattern(origin)))
      throw new Error('Chrome could not register this host. Check site access and retry.')
  }

  // The router serializes repository writes and their fan-out. A single
  // session marker therefore covers the gap between a durable local commit
  // and all per-document journals, including the first save on a new site.
  private async commit<T>(panel: Panel, origins: Set<string>, update: () => Promise<T>) {
    await chrome.storage.session.set({ [commitPending]: true })
    let value: T
    try {
      value = await update()
    } catch (e) {
      await chrome.storage.session.remove(commitPending).catch(() => undefined)
      throw e
    }
    for (const origin of origins) this.broadcast({ event: 'CHANGED', origin }, panel)
    const applied = await this.apply(origins)
    try { await chrome.storage.session.remove(commitPending) }
    catch (e) { applied.failure ??= errorMessage(e) }
    return { value, applied }
  }

  private async revoke(origin: string) {
    const pattern = hostPattern(origin)
    await requireGrant(origin)
    // Host grants are shared by all ports. Clear every reachable document
    // before Chrome revokes our ability to remove the exact USER layer.
    for (const tab of await chrome.tabs.query({})) {
      const site = pageOrigin(tab.url)
      if (!site || hostPattern(site) !== pattern || tab.id === undefined || tab.discarded) continue
      const t = await connectDocument(tab.id, site)
      await content(t, 'STOP')
      await this.engine.replace(t, null, { force: true })
    }
    if (!await chrome.permissions.remove({ origins: [pattern] }) || await allowed(origin))
      throw new Error('Access is still granted. Review site access in Chrome.')
  }

  private async list(): Promise<ManagedSite[]> {
    const sites = await Promise.all((await this.repo.list()).map(async style => ({
      origin: style.origin, style, granted: await allowed(style.origin),
    })))
    const extra: ManagedSite[] = []
    for (const pattern of await patterns()) {
      if (!sites.some(s => hostPattern(s.origin) === pattern))
        extra.push({ origin: normalizeOrigin(pattern), granted: true, style: null })
    }
    return [...sites, ...extra]
  }

  picked(target: DocumentTarget, result: Pick) {
    for (const panel of this.panels) {
      if (panel.picker === result.sessionId && same(panel.target, target)) {
        panel.picker = undefined
        panel.send({ event: 'PICK_RESULT', target, result })
        break
      }
    }
  }

  async route(panel: Panel, request: Request): Promise<Output<Request['type']>> {
    if (!this.panels.has(panel) && request.type !== 'SAVE_DRAFT') throw new Error('Panel closed.')
    const p = request.payload
    if ('target' in p && !same(panel.target, p.target)) throw new Error('Editor binding expired. Reload the page.')
    switch (request.type) {
      case 'GET_CONTEXT': return this.context(panel, request.payload.tabId, request.payload.windowId)
      case 'GRANT_SYNC': {
        const { origin } = request.payload
        if (panel.offered !== origin && panel.target?.origin !== origin) throw new Error('Site changed. Retry.')
        await requireGrant(origin)
        await this.registerSite(origin)
        const result = await this.apply(new Set([origin]))
        if (result.failure) throw new Error(result.failure)
        return null
      }
      case 'GET_SETTINGS': return this.repo.getSettings()
      case 'SETTINGS': await this.repo.setSettings(request.payload.settings); return null
      case 'PREVIEW': {
        const { target, revision, sequence, css } = request.payload
        const current = () => sequence === panel.sequence && this.panels.has(panel) && same(panel.target, target)
        if (!current()) return null
        const { style } = await this.repo.get(target.origin)
        if ((style?.revision ?? 0) !== revision) throw new ConflictError()
        await this.engine.replace(target, style, { preview: css, owner: panel.id, current })
        return null
      }
      case 'REVERT':
      case 'END_PREVIEW': {
        const { target } = request.payload
        if (request.type === 'REVERT') await this.repo.revert(target.origin, request.payload.revision)
        const { style } = await this.repo.get(target.origin)
        await this.engine.replace(target, style, { end: panel.id })
        return null
      }
      case 'SAVE_DRAFT': {
        const { target, css, revision } = request.payload
        await this.repo.saveDraft(target.origin, css, revision)
        return null
      }
      case 'LATEST': return this.repo.get(request.payload.target.origin)
      case 'SAVE': {
        const { target, revision, css } = request.payload
        await validate(target, true)
        const { value: style, applied } = await this.commit(panel, new Set([target.origin]),
          () => this.repo.save(target.origin, css, revision))
        return { style, applied }
      }
      case 'TOGGLE': {
        const { origin, revision, enabled } = request.payload
        if (enabled) await requireGrant(origin)
        const { value: style, applied } = await this.commit(panel, new Set([origin]),
          () => this.repo.toggle(origin, enabled, revision))
        return { style, applied }
      }
      case 'DELETE': {
        const { origin, revision } = request.payload
        if (!revision) throw new ConflictError()
        return (await this.commit(panel, new Set([origin]), () => this.repo.delete(origin, revision))).applied
      }
      case 'REVOKE': await this.revoke(request.payload.origin); return null
      case 'LIST': return this.list()
      case 'BACKUP': return this.repo.exportBackup()
      case 'RESTORE': {
        const { backup, mode, expected } = request.payload
        const changed = new Set(backup.styles.map(s => s.origin))
        if (mode === 'replace') for (const item of expected) changed.add(item.origin)
        return (await this.commit(panel, changed, () => this.repo.importBackup(backup, mode, expected))).applied
      }
      case 'DOM_CONTEXT': {
        const { target } = request.payload
        await validate(target, true)
        const snapshot = await content(target, 'DOM_CONTEXT', { documentId: target.documentId })
        if (!same(panel.target, target) || !isDomSnapshot(snapshot, target.documentId))
          throw new Error('Page suggestions changed. Retry Refresh DOM.')
        return snapshot
      }
      case 'PICK_START': {
        const { target, sessionId } = request.payload
        await validate(target, true)
        await content(target, 'PICK_START', { sessionId })
        panel.picker = sessionId
        return null
      }
      case 'PICK_CANCEL': {
        const { target, sessionId } = request.payload
        if (panel.picker === sessionId) {
          panel.picker = undefined
          await content(target, 'PICK_CANCEL', { sessionId })
        }
        return null
      }
    }
  }
}
