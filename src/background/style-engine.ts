import type { DocumentTarget, SiteStyle } from '../shared/types'
import { assertCss, assertRevision, byteLength } from '../shared/validation'
import { assertTarget, identifier, record, same } from '../shared/messages'
import { validate } from './registry'

export class Serial {
  private tail: Promise<unknown> = Promise.resolve()
  private count = 0
  get idle() { return this.count === 0 }
  run<T>(task: () => Promise<T>): Promise<T> {
    this.count++
    const work = this.tail.then(task).finally(() => { this.count-- })
    this.tail = work.catch(() => undefined)
    return work
  }
}

// A stable record has one effective USER layer, or an empty preview masking
// the saved layer. A pending record lists every CSS string that may be live.
interface Layer {
  target: DocumentTarget
  revision: number
  css: string
  owner?: string
  pending?: string[]
}
const prefix = 'layer:'
function keyFor(t: DocumentTarget) { return prefix + t.tabId + ':' + t.documentId }
function read(key: string, value: unknown): Layer {
  if (!record(value)) throw new Error('Invalid session record. Reload the page.')
  assertTarget(value.target)
  assertCss(value.css)
  assertRevision(value.revision)
  if (key !== keyFor(value.target) || (value.owner !== undefined && !identifier(value.owner)))
    throw new Error('Invalid layer identity.')
  if (value.pending !== undefined) {
    if (!Array.isArray(value.pending) || !value.pending.length || value.pending.length > 2)
      throw new Error('Invalid session journal.')
    value.pending.forEach(assertCss)
  }
  return value as unknown as Layer
}

export type Intent = { preview: string; owner: string; current: () => boolean }
  | { end: string } | { preserve: (owner: string) => boolean } | { force: true }

export class StyleEngine {
  private readonly queues = new Map<string, Serial>()
  private readonly writes = new Serial()
  constructor(
    private readonly session = chrome.storage.session,
    private readonly scripting = chrome.scripting,
    private readonly check = validate,
  ) {}

  async layers() {
    return Object.entries(await this.session.get(null)).filter(([key]) => key.startsWith(prefix))
      .map(([key, value]) => read(key, value))
  }
  async forget(tabId: number) {
    const keys = (await this.layers()).filter(l => l.target.tabId === tabId).map(l => keyFor(l.target))
    if (keys.length) await this.session.remove(keys)
  }
  async forgetDocument(target: DocumentTarget) {
    const key = keyFor(target)
    const value: unknown = (await this.session.get(key))[key]
    if (value !== undefined && same(read(key, value).target, target)) await this.session.remove(key)
  }

  private write(key: string, layer: Layer) {
    return this.writes.run(async () => {
      if (!layer.css && !layer.owner && !layer.pending) return this.session.remove(key)
      // Reserve room for recovery. Chrome also enforces its own in-memory quota.
      const size = await this.session.getBytesInUse(null) - await this.session.getBytesInUse(key)
      if (size + byteLength(JSON.stringify(layer)) + key.length > 8 * 1024 * 1024)
        throw new Error('Session style limit reached. Close unused tabs and retry.')
      await this.session.set({ [key]: layer })
    })
  }

  replace(t: DocumentTarget, saved: SiteStyle | null, intent: Intent): Promise<void> {
    const key = keyFor(t)
    const queue = this.queues.get(key) ?? new Serial()
    this.queues.set(key, queue)
    return queue.run(async () => {
      if (saved && saved.origin !== t.origin) throw new Error('Rule belongs to a different site.')
      const stored: unknown = (await this.session.get(key))[key]
      const old = stored === undefined ? undefined : read(key, stored)
      if (old && !same(old.target, t)) throw new Error('Incorrect layer target.')
      if ('end' in intent && old?.owner !== intent.end) return
      const revision = saved?.revision ?? 0
      if ('preserve' in intent && old?.owner && !old.pending && old.revision === revision &&
          saved?.enabled !== false && intent.preserve(old.owner)) return
      const preview = 'preview' in intent && saved?.enabled !== false
      if (preview && !intent.current()) return
      const next: Layer = { target: t, revision, css: preview ? intent.preview : saved?.enabled ? saved.css : '' }
      if (preview) next.owner = intent.owner
      assertCss(next.css)
      await this.check(t, preview)
      // A newer sequence may have arrived while permissions or PING were
      // pending. Keep the existing layer in place until the latest one is ready.
      if (preview && !intent.current()) return
      if (old && !old.pending && old.css === next.css) {
        if (old.owner !== next.owner || old.revision !== next.revision) await this.write(key, next)
        return
      }
      if (!old && !next.css && !next.owner) return
      const previous = old?.pending ?? (old?.css ? [old.css] : [])
      // Journal before any browser side effect. removeCSS is a no-op for a
      // missing exact match, so replay after interruption is idempotent.
      if (previous.length) await this.write(key, { ...next, pending: previous })
      const target = { tabId: t.tabId, documentIds: [t.documentId] }
      for (const css of previous) {
        await this.scripting.removeCSS({ target, css, origin: 'USER' })
      }
      if (next.css) {
        // The only possible live layer is now the next one. Avoid counting
        // the same (potentially large) string twice against the session budget.
        await this.write(key, { ...next, css: '', pending: [next.css] })
        await this.check(t, preview)
        if (preview && !intent.current()) return
        await this.scripting.insertCSS({ target, css: next.css, origin: 'USER' })
      }
      await this.write(key, next)
    }).finally(() => {
      // The service worker serializes transactions. Only distinct documents
      // are scheduled concurrently within one transaction.
      if (queue.idle && this.queues.get(key) === queue) this.queues.delete(key)
    })
  }
}
