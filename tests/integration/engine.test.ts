import { afterEach, describe, expect, it, vi } from 'vitest'
import { Controller, type Panel } from '../../src/background/controller'
import { StyleEngine } from '../../src/background/style-engine'
import type { DocumentTarget, SiteStyle } from '../../src/shared/types'
import { byteLength } from '../../src/shared/validation'

const page: DocumentTarget = { tabId: 7, documentId: 'original', origin: 'https://example.test:7443' }
const key = 'layer:7:original'
const saved: SiteStyle = {
  schemaVersion: 1, origin: page.origin, enabled: true, revision: 1, updatedAt: 1,
  css: '/* 雪 */\r\nbody { color: red !important; }\n',
}
const changed = { ...saved, revision: 2, css: 'main { display: grid }' }
const force = { force: true } as const
const preview = (css: string, owner = 'first') => ({ preview: css, owner, current: () => true })
const expected = (css: string, { tabId, documentId } = page) => ({
  target: { tabId, documentIds: [documentId] }, css, origin: 'USER',
})

class Session {
  records: Record<string, unknown> = {}
  occupied = 0
  writes = 0
  failAt = 0

  setAccessLevel = vi.fn().mockResolvedValue(undefined)

  async get(key: string | string[] | null) {
    if (key === null) return structuredClone(this.records)
    if (Array.isArray(key)) return Object.fromEntries(key.filter(id => Object.hasOwn(this.records, id))
      .map(id => [id, structuredClone(this.records[id])]))
    return Object.hasOwn(this.records, key) ? { [key]: structuredClone(this.records[key]) } : {}
  }

  async set(data: Record<string, unknown>) {
    if (++this.writes === this.failAt) throw new Error('Session write failed')
    Object.assign(this.records, structuredClone(data))
  }

  async remove(keys: string | string[]) {
    for (const id of [keys].flat()) delete this.records[id]
  }

  async getBytesInUse(key: string | string[] | null) {
    return Object.entries(await this.get(key)).reduce((total, [id, value]) =>
      total + byteLength(id + JSON.stringify(value)), key === null ? this.occupied : 0)
  }
}

function setup() {
  const session = new Session()
  const check = vi.fn<(target: DocumentTarget, active?: boolean) => Promise<void>>().mockResolvedValue(undefined)
  const insertCSS = vi.fn<(input: chrome.scripting.CSSInjection) => Promise<void>>().mockResolvedValue(undefined)
  const removeCSS = vi.fn<typeof insertCSS>().mockResolvedValue(undefined)
  // Recreate only the worker. Session storage and browser side effects survive.
  const worker = () => new StyleEngine(
    session as unknown as typeof chrome.storage.session,
    { insertCSS, removeCSS } as unknown as typeof chrome.scripting,
    check,
  )
  return { session, check, insertCSS, removeCSS, worker, engine: worker() }
}

describe('one exact USER layer per document', () => {
  it('replaces exact bytes in order, even after restart, and skips identical CSS', async () => {
    const { engine, worker, insertCSS, removeCSS } = setup()
    await engine.replace(page, saved, force)
    const next = worker()
    await next.replace(page, saved, force)
    await next.replace(page, changed, force)
    expect(insertCSS.mock.calls).toEqual([[expected(saved.css)], [expected(changed.css)]])
    expect(removeCSS.mock.calls).toEqual([[expected(saved.css)]])
    expect(removeCSS.mock.invocationCallOrder[0]).toBeLessThan(insertCSS.mock.invocationCallOrder[1])
    expect(await next.layers()).toEqual([{ target: page, revision: 2, css: changed.css }])
  })

  it('empty preview masks saved CSS until its owner ends it, empty save clears the layer', async () => {
    const { engine, insertCSS, removeCSS } = setup()
    await engine.replace(page, saved, force)
    await engine.replace(page, saved, preview(''))
    await engine.replace(page, saved, { preserve: owner => owner === 'first' })
    expect(await engine.layers()).toEqual([{ target: page, revision: 1, css: '', owner: 'first' }])
    await engine.replace(page, saved, { end: 'first' })
    await engine.replace(page, { ...changed, css: '' }, force)
    expect(insertCSS.mock.calls).toEqual([[expected(saved.css)], [expected(saved.css)]])
    expect(removeCSS.mock.calls).toEqual([[expected(saved.css)], [expected(saved.css)]])
    expect(await engine.layers()).toEqual([])
  })

  it('superseded owners cannot end a newer preview, and save can promote it without reinsertion', async () => {
    const { engine, insertCSS, removeCSS } = setup()
    await engine.replace(page, null, preview(saved.css))
    await engine.replace(page, null, preview(changed.css, 'second'))
    await engine.replace(page, null, { end: 'first' })
    expect(await engine.layers()).toEqual([{ target: page, revision: 0, owner: 'second', css: changed.css }])
    await engine.replace(page, changed, force)
    await engine.replace(page, changed, { end: 'second' })
    expect(await engine.layers()).toEqual([{ target: page, revision: 2, css: changed.css }])
    expect(insertCSS).toHaveBeenCalledTimes(2)
    expect(removeCSS.mock.calls).toEqual([[expected(saved.css)]])
  })

  it('disabled rules supersede every preview, even a preserved one', async () => {
    const { engine, insertCSS, removeCSS } = setup()
    await engine.replace(page, saved, preview(changed.css))
    const disabled = { ...saved, enabled: false }
    await engine.replace(page, disabled, { preserve: () => true })
    await engine.replace(page, disabled, preview('ignored'))
    expect(await engine.layers()).toEqual([])
    expect(insertCSS.mock.calls).toEqual([[expected(changed.css)]])
    expect(removeCSS.mock.calls).toEqual([[expected(changed.css)]])
  })
})

describe('host registration and commit recovery', () => {
  afterEach(() => vi.unstubAllGlobals())

  const pattern = 'https://example.test/*'
  const context = {
    v: 1, type: 'GET_CONTEXT', requestId: 'initial', payload: { tabId: page.tabId, windowId: 5 },
  } as const

  function environment() {
    const local = new Session()
    const session = new Session()
    const grants = new Set<string>()
    const tab = { id: page.tabId, windowId: 5, active: true, url: page.origin + '/home' }
    const registered: chrome.scripting.RegisteredContentScript[] = []
    const scripting = {
      getRegisteredContentScripts: async () => registered,
      registerContentScripts: async (entries: chrome.scripting.RegisteredContentScript[]) => {
        if (entries.some(script => script.matches?.includes('https://unsupported.test/*')))
          throw new Error('Rejected host')
        registered.push(...entries)
      },
      unregisterContentScripts: async ({ ids }: { ids: string[] }) => {
        for (const id of ids) registered.splice(registered.findIndex(script => script.id === id), 1)
      },
      executeScript: vi.fn().mockResolvedValue([{ documentId: page.documentId, frameId: 0 }]),
      insertCSS: vi.fn().mockResolvedValue(undefined),
      removeCSS: vi.fn().mockResolvedValue(undefined),
    }
    vi.stubGlobal('chrome', {
      storage: { local, session },
      permissions: {
        getAll: async () => ({ origins: Array.from(grants) }),
        contains: async ({ origins }: { origins: string[] }) => origins.every(p => grants.has(p)),
      },
      tabs: {
        query: async () => [tab],
        get: async () => tab,
        sendMessage: async () => ({ ok: true, data: { origin: page.origin } }),
      },
      scripting,
    })
    const controller = new Controller()
    const panel: Panel = { id: 'editor', sequence: 0, send: vi.fn() }
    controller.panels.add(panel)
    return { controller, panel, local, session, grants, registered, scripting }
  }

  it('only connects after a specific grant, even when onAdded arrives before GRANT_SYNC', async () => {
    const { controller, panel, grants, registered, scripting } = environment()
    await controller.init()
    expect(await controller.route(panel, context)).toEqual({ state: 'grant', origin: page.origin, pattern })
    const sync = { v: 1, type: 'GRANT_SYNC', requestId: 'grant', payload: { origin: page.origin } } as const
    await expect(controller.route(panel, sync)).rejects.toThrow(/access required/i)
    expect(scripting.executeScript).not.toHaveBeenCalled()
    expect(registered).toHaveLength(0)
    grants.add(pattern).add('https://unsupported.test/*').add('http://*/*')
    await controller.permissionsChanged(false)
    await controller.route(panel, sync)
    expect(registered).toMatchObject([{
      matches: [pattern], js: ['content.js'], allFrames: false, world: 'ISOLATED',
      runAt: 'document_start', persistAcrossSessions: true,
    }])
    expect(await controller.route(panel, context)).toMatchObject({ state: 'ready', target: page })
    expect(scripting.insertCSS).not.toHaveBeenCalled()
    grants.clear()
    await controller.permissionsChanged(true)
    expect(registered).toHaveLength(0)
    expect(panel.target).toBeUndefined()
    expect(panel.send).toHaveBeenLastCalledWith({ event: 'REFRESH', warning: expect.stringMatching(/reload/i) })
  })

  it('recovers a committed first save interrupted before any document journal existed', async () => {
    const { controller, grants, local, session, scripting } = environment()
    grants.add(pattern)
    local.records['style:' + page.origin] = saved
    session.records.commitPending = true
    await controller.init()
    expect(scripting.insertCSS.mock.calls).toEqual([[expected(saved.css)]])
    expect(session.records.commitPending).toBeUndefined()
    expect(session.records[key]).toMatchObject({ target: page, css: saved.css, revision: saved.revision })
  })

  it('keeps durable save success and application failure distinct, then replays on restart', async () => {
    const { controller, panel, grants, local, session, scripting } = environment()
    grants.add(pattern)
    await controller.init()
    await controller.route(panel, context)
    scripting.insertCSS.mockRejectedValueOnce(new Error('Browser insert failed'))
    const reply = await controller.route(panel, {
      v: 1, type: 'SAVE', requestId: 'save', payload: { target: page, css: saved.css, revision: 0 },
    })
    expect(reply).toMatchObject({
      style: { revision: 1, css: saved.css }, applied: { count: 0, failure: 'Browser insert failed' },
    })
    expect(local.records['style:' + page.origin]).toMatchObject({ css: saved.css })
    expect(session.records[key]).toMatchObject({ pending: [saved.css] })
    await new Controller().init()
    expect(scripting.insertCSS).toHaveBeenCalledTimes(2)
    expect(session.records[key]).toEqual({ target: page, css: saved.css, revision: 1 })
  })
})

describe('session journal and service worker restart', () => {
  it('keeps all pending candidates when removal fails and replays them before inserting', async () => {
    const { session, engine, worker, insertCSS, removeCSS } = setup()
    const pending = [saved.css, changed.css]
    session.records[key] = { target: page, revision: 1, css: changed.css, owner: 'first', pending }
    removeCSS.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Removal failed'))
    await expect(engine.replace(page, saved, force)).rejects.toThrow('Removal failed')
    expect(insertCSS).not.toHaveBeenCalled()
    expect(session.records[key]).toMatchObject({ pending })
    await worker().replace(page, saved, force)
    expect(removeCSS.mock.calls).toEqual([...pending, ...pending].map(css => [expected(css)]))
    expect(removeCSS.mock.invocationCallOrder[3]).toBeLessThan(insertCSS.mock.invocationCallOrder[0])
    expect(insertCSS.mock.calls).toEqual([[expected(saved.css)]])
    expect(session.records[key]).toEqual({ target: page, revision: 1, css: saved.css })
  })

  it.each(['insert', 'final session write'])('recovers after failed %s without stacking layers', async failure => {
    const { session, worker, engine, insertCSS, removeCSS } = setup()
    if (failure === 'insert') insertCSS.mockRejectedValueOnce(new Error('Browser insert failed'))
    else session.failAt = 2
    await expect(engine.replace(page, saved, preview(changed.css))).rejects.toThrow(/failed/)
    expect(session.records[key]).toMatchObject({ owner: 'first', pending: [changed.css] })
    await worker().replace(page, saved, { preserve: () => false })
    expect(removeCSS.mock.calls).toEqual([[expected(changed.css)]])
    expect(insertCSS.mock.calls).toEqual([[expected(changed.css)], [expected(saved.css)]])
    expect(session.records[key]).toEqual({ target: page, revision: 1, css: saved.css })
  })

  it('fails before removing the live layer when its recovery journal would exceed the quota', async () => {
    const { session, engine, insertCSS, removeCSS } = setup()
    await engine.replace(page, saved, force)
    const previous = structuredClone(session.records)
    session.occupied = 8 * 1024 * 1024 - await session.getBytesInUse(null)
    await expect(engine.replace(page, changed, force)).rejects.toThrow(/limit/i)
    expect(session.records).toEqual(previous)
    expect(removeCSS).not.toHaveBeenCalled()
    expect(insertCSS).toHaveBeenCalledOnce()
  })

  it('rejects malformed candidate records and mismatched rule or stored target origins', async () => {
    const { session, engine, insertCSS, removeCSS } = setup()
    const otherOrigin = 'https://example.test'
    await expect(engine.replace(page, { ...saved, origin: otherOrigin }, force)).rejects.toThrow()
    const layer = { target: page, revision: 1, css: saved.css }
    for (const corrupt of [
      { pending: [] }, { pending: [123] }, { pending: ['a', 'b', 'c'] }, { owner: 'bad owner' },
      { target: { ...page, documentId: 'different' } }, { target: { ...page, origin: otherOrigin } },
    ]) {
      session.records[key] = { ...layer, ...corrupt }
      await expect(engine.replace(page, saved, force)).rejects.toThrow()
    }
    expect(insertCSS).not.toHaveBeenCalled()
    expect(removeCSS).not.toHaveBeenCalled()
  })
})

describe('navigation and pending work', () => {
  it('checks the same active document again just before insert and allows a later fresh attempt', async () => {
    const { engine, check, insertCSS } = setup()
    check.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Stale document'))
    await expect(engine.replace(page, saved, preview(changed.css))).rejects.toThrow('Stale document')
    expect(check.mock.calls).toEqual([[page, true], [page, true]])
    expect(insertCSS).not.toHaveBeenCalled()
    const fresh = { ...page, documentId: 'next' }
    await engine.replace(fresh, saved, force)
    expect(insertCSS.mock.calls).toEqual([[expected(saved.css, fresh)]])
    await engine.forgetDocument(page)
    expect(await engine.layers()).toEqual([{ target: fresh, revision: 1, css: saved.css }])
  })

  it('drops stale sequences both before validation and during asynchronous work', async () => {
    const { engine, check, insertCSS, removeCSS } = setup()
    await engine.replace(page, saved, { ...preview('stale'), current: () => false })
    expect(check).not.toHaveBeenCalled()
    await engine.replace(page, saved, force)
    insertCSS.mockClear()
    const current = vi.fn().mockReturnValueOnce(true).mockReturnValue(false)
    await engine.replace(page, saved, { ...preview('superseded'), current })
    expect(insertCSS).not.toHaveBeenCalled()
    expect(removeCSS).not.toHaveBeenCalled()
    await engine.replace(page, saved, preview(changed.css))
    expect(insertCSS.mock.calls).toEqual([[expected(changed.css)]])
  })

  it('retains cached documents for exact rollback, cleans only the departing document and then the tab', async () => {
    const { engine, worker, removeCSS } = setup()
    const next = { ...page, documentId: 'other' }
    await engine.replace(page, saved, preview(changed.css))
    await engine.replace(next, saved, force)
    await engine.forgetDocument({ ...page, origin: 'https://other.test' })
    expect(await engine.layers()).toHaveLength(2)
    const restored = worker()
    await restored.replace(page, saved, { preserve: () => false })
    expect(removeCSS.mock.calls).toEqual([[expected(changed.css)]])
    await restored.forgetDocument(next)
    expect(await restored.layers()).toEqual([{ target: page, revision: 1, css: saved.css }])
    await restored.forget(page.tabId)
    expect(await restored.layers()).toEqual([])
  })

  it('serializes competing writes per document while another tab can finish independently', async () => {
    const { engine, insertCSS, removeCSS } = setup()
    const other = { ...page, tabId: 8, documentId: 'other' }
    let release!: () => void
    let entered!: () => void
    const blocked = new Promise<void>(resolve => { release = resolve })
    const started = new Promise<void>(resolve => { entered = resolve })
    insertCSS.mockImplementationOnce(async () => { entered(); await blocked })
    const first = engine.replace(page, saved, force)
    await started
    const second = engine.replace(page, changed, force)
    await engine.replace(other, saved, force)
    expect(removeCSS).not.toHaveBeenCalled()
    release()
    await Promise.all([first, second])
    expect(insertCSS.mock.calls).toEqual([[expected(saved.css)], [expected(saved.css, other)], [expected(changed.css)]])
    expect(removeCSS.mock.calls).toEqual([[expected(saved.css)]])
    await engine.forget(page.tabId)
    expect(await engine.layers()).toEqual([{ target: other, revision: 1, css: saved.css }])
  })
})
