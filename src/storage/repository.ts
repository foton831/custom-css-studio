import { DEFAULT_SETTINGS, STORAGE_LIMIT } from '../shared/constants'
import type { Backup, Draft, Settings, SiteData, SiteStyle } from '../shared/types'
import {
  assertCss,
  assertDraft,
  assertOrigin,
  assertRevision,
  assertSettings,
  assertStyle,
  byteLength,
} from '../shared/validation'
import { stringifyBackup } from './backup'

type Records = Record<string, unknown>
type Revision = Pick<SiteStyle, 'origin' | 'revision'>

interface LocalArea {
  setAccessLevel(options: { accessLevel: 'TRUSTED_CONTEXTS' }): Promise<void>
  get(keys: string[] | null): Promise<Records>
  getBytesInUse(keys: string[] | null): Promise<number>
  set(values: Records): Promise<void>
  remove(keys: string[]): Promise<void>
}

export class ConflictError extends Error {
  readonly code = 'CONFLICT'
  constructor() {
    super('Saved rules changed. Review the latest version before overwriting.')
  }
}

function expectedStyle(style: SiteStyle | null, revision: number): void {
  assertRevision(revision)
  if ((style?.revision ?? 0) !== revision) throw new ConflictError()
}

function readStyle(origin: string, value: unknown): SiteStyle | null {
  if (value === undefined || value === null) return null
  assertStyle(value)
  if (value.origin !== origin) throw new Error('Stored rule has a mismatched origin.')
  return value
}

/**
 * The service worker serializes all mutations, including cross-site imports.
 * A single set updates related records together. Null marks a cleared record
 * until compaction, avoiding a separate remove that could lose a draft or
 * leave a partial restore if the worker shuts down between API calls.
 */
export class Repository {
  constructor(private readonly area: LocalArea = chrome.storage.local) {}

  async init(): Promise<void> {
    await this.area.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
    const data = await this.area.get(null)
    if (data.schemaVersion !== undefined && data.schemaVersion !== 1) {
      throw new Error('Unsupported local storage version. Your data has been preserved.')
    }

    const unused = Object.keys(data).filter(key =>
      (key.startsWith('style:') || key.startsWith('draft:')) && data[key] === null)
    if (unused.length) await this.area.remove(unused)

    // The initial migration can adopt unversioned stores with valid v1 rules.
    const changes: Records = {}
    if (data.schemaVersion === undefined) changes.schemaVersion = 1
    if (data.settings === undefined) changes.settings = DEFAULT_SETTINGS
    if (data.revisionClock === undefined) {
      let highest = 0
      for (const [key, value] of Object.entries(data)) {
        if (key.startsWith('style:')) {
          highest = Math.max(highest, readStyle(key.slice(6), value)?.revision ?? 0)
        }
      }
      changes.revisionClock = highest
    } else {
      assertRevision(data.revisionClock)
    }
    if (Object.keys(changes).length) await this.write(changes)
  }

  private async write(changes: Records): Promise<void> {
    const [total, replaced] = await Promise.all([
      this.area.getBytesInUse(null),
      this.area.getBytesInUse(Object.keys(changes)),
    ])
    let projected = total - replaced
    for (const [key, value] of Object.entries(changes)) {
      projected += byteLength(key) + byteLength(JSON.stringify(value))
    }
    if (projected > STORAGE_LIMIT) {
      throw new Error('Local storage exceeds 8 MiB. Export and remove unused rules, then retry.')
    }
    await this.area.set(changes)
  }

  /** A shared counter keeps revisions unique even after deletion and re-creation. */
  private async clock(): Promise<number> {
    const { revisionClock } = await this.area.get(['revisionClock'])
    assertRevision(revisionClock)
    return revisionClock
  }

  async get(origin: string): Promise<SiteData> {
    assertOrigin(origin)
    const styleKey = 'style:' + origin
    const draftKey = 'draft:' + origin
    const data = await this.area.get([styleKey, draftKey])
    const style = readStyle(origin, data[styleKey])
    const draft = data[draftKey]
    if (draft === undefined || draft === null) return { style, draft: null }
    assertDraft(draft)
    if (draft.origin !== origin) throw new Error('Stored draft has a mismatched origin.')
    return { style, draft }
  }

  async list(): Promise<SiteStyle[]> {
    const records = await this.area.get(null)
    const styles: SiteStyle[] = []
    for (const [key, value] of Object.entries(records)) {
      if (!key.startsWith('style:')) continue
      const style = readStyle(key.slice(6), value)
      if (style) styles.push(style)
    }
    return styles.sort((a, b) => a.origin.localeCompare(b.origin))
  }

  async saveDraft(origin: string, css: string, baseRevision: number): Promise<Draft> {
    assertCss(css)
    assertRevision(baseRevision)
    const { style, draft } = await this.get(origin)
    if (baseRevision > (style?.revision ?? 0) || (draft && draft.baseRevision > baseRevision)) {
      throw new ConflictError()
    }
    // Preserve the actual base on a stale edit. The panel must surface the conflict.
    const next = { origin, css, baseRevision, updatedAt: Date.now() }
    await this.write({ ['draft:' + origin]: next })
    return next
  }

  async save(origin: string, css: string, expectedRevision: number): Promise<SiteStyle> {
    assertCss(css)
    const { style, draft } = await this.get(origin)
    expectedStyle(style, expectedRevision)
    return this.commit(origin, css, style?.enabled ?? true, draft ? null : undefined)
  }

  async toggle(origin: string, enabled: boolean, expectedRevision: number): Promise<SiteStyle> {
    if (typeof enabled !== 'boolean') throw new Error('Invalid rule state.')
    const { style, draft } = await this.get(origin)
    expectedStyle(style, expectedRevision)
    if (!style) throw new Error('Save this rule before changing its state.')
    // No CSS changed, so a draft based on this revision remains current.
    return this.commit(origin, style.css, enabled, draft?.baseRevision === expectedRevision ? draft : undefined)
  }

  private async commit(origin: string, css: string, enabled: boolean, draft?: Draft | null): Promise<SiteStyle> {
    const revision = await this.clock() + 1
    assertRevision(revision)
    const next: SiteStyle = { schemaVersion: 1, origin, css, enabled, revision, updatedAt: Date.now() }
    const changes: Records = { revisionClock: revision, ['style:' + origin]: next }
    if (draft !== undefined) changes['draft:' + origin] = draft && { ...draft, baseRevision: revision }
    await this.write(changes)
    return next
  }

  async revert(origin: string, expectedRevision: number): Promise<void> {
    const { style } = await this.get(origin)
    expectedStyle(style, expectedRevision)
    await this.area.remove(['draft:' + origin])
  }

  async delete(origin: string, expectedRevision: number): Promise<void> {
    const { style } = await this.get(origin)
    expectedStyle(style, expectedRevision)
    await this.area.remove(['style:' + origin, 'draft:' + origin])
  }

  async getSettings(): Promise<Settings> {
    const { settings } = await this.area.get(['settings'])
    assertSettings(settings)
    return settings
  }

  async setSettings(settings: Settings): Promise<void> {
    assertSettings(settings)
    await this.write({ settings })
  }

  async exportBackup(): Promise<Backup> {
    return { schemaVersion: 1, settings: await this.getSettings(), styles: await this.list() }
  }

  async importBackup(backup: Backup, mode: 'merge' | 'replace', expected: Revision[]): Promise<SiteStyle[]> {
    stringifyBackup(backup)
    if (mode !== 'merge' && mode !== 'replace') throw new Error('Unknown restore mode.')
    const current = await this.list()
    if (!Array.isArray(expected) || expected.length !== current.length) throw new ConflictError()
    const reviewed = new Map(expected.map(site => [site.origin, site.revision]))
    if (current.some(site => reviewed.get(site.origin) !== site.revision)) throw new ConflictError()

    const changes: Records = { settings: backup.settings }
    const result = new Map(current.map(style => [style.origin, style]))
    if (mode === 'replace') {
      for (const style of current) changes['style:' + style.origin] = null
      result.clear()
    }

    let revision = await this.clock()
    const updatedAt = Date.now()
    for (const style of backup.styles) {
      const restored = { ...style, revision: ++revision, enabled: false, updatedAt }
      changes['style:' + style.origin] = restored
      result.set(style.origin, restored)
    }
    assertRevision(revision)
    changes.revisionClock = revision
    await this.write(changes)
    return Array.from(result.values())
  }
}
