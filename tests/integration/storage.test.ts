import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, STORAGE_LIMIT } from '../../src/shared/constants'
import type { Backup } from '../../src/shared/types'
import { ConflictError, Repository } from '../../src/storage/repository'

class LocalArea {
  records: Record<string, unknown> = {}
  accessLevel = ''
  failWrites = false

  async setAccessLevel({ accessLevel }: { accessLevel: string }) {
    this.accessLevel = accessLevel
  }

  async get(keys: string[] | null) {
    if (keys === null) return structuredClone(this.records)
    return Object.fromEntries(keys.filter(key => key in this.records).map(key => [key, this.records[key]]))
  }

  async getBytesInUse(keys: string[] | null) {
    return Object.entries(await this.get(keys)).reduce((count, [key, value]) =>
      count + new TextEncoder().encode(key + JSON.stringify(value)).length, 0)
  }

  async set(changes: Record<string, unknown>) {
    if (this.failWrites) throw new Error('Storage write failed')
    Object.assign(this.records, structuredClone(changes))
  }

  async remove(keys: string[]) {
    for (const key of keys) delete this.records[key]
  }
}

const a = 'https://example.test'
const b = 'https://example.test:3000'
let local: LocalArea
let repo: Repository

beforeEach(async () => {
  local = new LocalArea()
  repo = new Repository(local)
  await repo.init()
})

describe('settings and initialization', () => {
  it('limits local storage to trusted contexts and validates settings', async () => {
    expect(local.accessLevel).toBe('TRUSTED_CONTEXTS')
    expect(await repo.list()).toEqual([])
    expect(await repo.getSettings()).toEqual(DEFAULT_SETTINGS)
    await repo.setSettings({ ...DEFAULT_SETTINGS, theme: 'dark', fontSize: 24 })
    await repo.init()
    expect(await repo.getSettings()).toMatchObject({ theme: 'dark', fontSize: 24 })
    local.records.settings = {}
    await expect(repo.getSettings()).rejects.toThrow()
  })

  it('never resets a future schema or corrupt entries behind the user’s back', async () => {
    local.records.schemaVersion = 2
    await expect(repo.init()).rejects.toThrow()
    expect(local.records.schemaVersion).toBe(2)
    local.records['style:' + a] = { corrupt: true }
    await expect(repo.get(a)).rejects.toThrow()
    expect(local.records['style:' + a]).toEqual({ corrupt: true })
  })

  it('adopts existing v1 records without reusing revisions and compacts cleared drafts', async () => {
    const saved = await repo.save(a, 'A', 0)
    local.records = { ['style:' + a]: saved, ['draft:' + a]: null }
    await repo.init()
    expect(local.records.schemaVersion).toBe(1)
    expect(local.records).not.toHaveProperty(['draft:' + a])
    expect((await repo.save(a, 'B', saved.revision)).revision).toBeGreaterThan(saved.revision)
    local.records['style:' + b] = saved
    await expect(repo.get(b)).rejects.toThrow(/mismatched origin/)
  })
})

describe('serialized site operations', () => {
  it('drafts stay separate, including through a restart, toggle and revert', async () => {
    const draft = await repo.saveDraft(a, 'A', 0)
    expect(await repo.get(a)).toEqual({ style: null, draft })
    const saved = await repo.save(a, 'A', 0)
    expect(await repo.get(a)).toEqual({ style: saved, draft: null })
    expect(saved.enabled).toBe(true)
    await repo.saveDraft(a, 'changed', saved.revision)
    const off = await repo.toggle(a, false, saved.revision)
    expect(off.css).toBe('A')
    expect(await new Repository(local).get(a)).toMatchObject({
      style: { enabled: false },
      draft: { css: 'changed', baseRevision: off.revision },
    })
    await repo.revert(a, off.revision)
    expect(await repo.get(a)).toEqual({ style: off, draft: null })
    expect((await repo.save(a, '', off.revision)).enabled).toBe(false)
    expect(await repo.get(b)).toEqual({ style: null, draft: null })
  })

  it('compares revisions and refuses stale writes across delete and re-create', async () => {
    const first = await repo.save(a, 'A', 0)
    const next = await repo.save(a, 'B', first.revision)
    await expect(repo.save(a, 'lost', first.revision)).rejects.toBeInstanceOf(ConflictError)
    await expect(repo.toggle(a, false, first.revision)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(repo.delete(a, first.revision)).rejects.toBeInstanceOf(ConflictError)
    const staleDraft = await repo.saveDraft(a, 'stale', first.revision)
    expect(staleDraft.baseRevision).toEqual(first.revision)
    await repo.saveDraft(a, 'recent', next.revision)
    await expect(repo.saveDraft(a, 'older', first.revision)).rejects.toBeInstanceOf(ConflictError)
    await repo.delete(a, next.revision)
    await expect(repo.saveDraft(a, 'late', next.revision)).rejects.toBeInstanceOf(ConflictError)
    expect(await repo.get(a)).toEqual({ style: null, draft: null })
    const recreated = await repo.save(a, 'C', 0)
    expect(recreated.revision).toBeGreaterThan(next.revision)
    await expect(repo.save(a, 'lost', first.revision)).rejects.toBeInstanceOf(ConflictError)
  })

  it('keeps drafts intact when quota or storage writes fail', async () => {
    const draft = await repo.saveDraft(a, 'keep', 0)
    local.failWrites = true
    await expect(repo.save(a, 'A', 0)).rejects.toThrow('Storage write failed')
    local.failWrites = false
    local.records.filler = 'x'.repeat(STORAGE_LIMIT - await local.getBytesInUse(null) - 16)
    await expect(repo.save(a, 'A'.repeat(256), 0)).rejects.toThrow(/MiB/)
    expect(await repo.get(a)).toEqual({ style: null, draft })
  })
})

describe('restoring local backups', () => {
  it('checks the displayed revisions, never activates imports and never includes drafts', async () => {
    const first = await repo.save(a, 'A', 0)
    const existing = await repo.save(b, 'B', 0)
    const incoming: Backup = {
      schemaVersion: 1,
      settings: { ...DEFAULT_SETTINGS, theme: 'light' },
      styles: [
        { ...first, css: 'overwritten' },
        { ...first, origin: 'https://new.test', css: 'new' },
      ],
    }
    await repo.saveDraft(a, 'draft secret', first.revision)
    const expected = await repo.list()
    const merged = await repo.importBackup(incoming, 'merge', expected)
    expect(merged).toHaveLength(3)
    expect(merged.find(site => site.origin === b)).toEqual(existing)
    expect(merged.filter(site => site.enabled)).toEqual([existing])
    expect((await repo.get(a)).draft?.css).toBe('draft secret')
    expect((await repo.getSettings()).theme).toBe('light')
    expect(JSON.stringify(await repo.exportBackup())).not.toContain('draft secret')
    await expect(repo.importBackup(incoming, 'replace', expected)).rejects.toBeInstanceOf(ConflictError)
    expect(await repo.importBackup(incoming, 'replace', merged)).toHaveLength(2)
    expect((await repo.get(b)).style).toBeNull()
  })
})
