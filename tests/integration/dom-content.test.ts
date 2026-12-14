// @vitest-environment jsdom
import escape from 'css.escape'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { collectSnapshot } from '../../src/content/dom-context'
import { isDomSnapshot } from '../../src/content/dom-data'
import { selectorFor } from '../../src/content/selector'
import { Picker } from '../../src/content/picker'

vi.stubGlobal('CSS', { escape })

beforeEach(() => {
  document.head.innerHTML = '<style>:root { --from-sheet: private; } @media print { a {--nested: private;} }</style>'
  document.body.innerHTML = [
    '<article class="navbar 中文 md:hover" id="2xl" style="--inline: private">private</article>',
    '<input class="navbar" id="dup" value="private">',
    '<button data-test="private" id="dup"></button>',
    '<button></button><button></button>',
    '<a href="https://private.invalid" class="md:hover point.a"></a>',
    '<a></a>',
  ].join('')
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.replaceChildren()
  document.head.replaceChildren()
})

describe('DOM context', () => {
  it('rejects stale document IDs, malformed candidates and unexpected payloads', async () => {
    const snapshot = await collectSnapshot('doc')
    expect(isDomSnapshot(snapshot, 'doc')).toBe(true)
    expect(isDomSnapshot(snapshot, 'stale')).toBe(false)
    expect(isDomSnapshot({ ...snapshot, unexpected: true }, 'doc')).toBe(false)
    expect(isDomSnapshot({ ...snapshot, ids: [{ name: 'id', count: -1 }] }, 'doc')).toBe(false)
    expect(isDomSnapshot({ ...snapshot, customProperties: ['not-a-variable'] }, 'doc')).toBe(false)
    expect(isDomSnapshot({ ...snapshot, classes: [{ name: 'bad\nname', count: 1 }] }, 'doc')).toBe(false)
  })

  it('reads names only and supports rescan after DOM changes', async () => {
    const snapshot = await collectSnapshot('doc')
    expect(snapshot.customProperties).toEqual(expect.arrayContaining(['--from-sheet', '--nested', '--inline']))
    expect(snapshot.classes).toContainEqual({ name: 'navbar', count: 2 })
    expect(snapshot.ids).toContainEqual({ name: 'dup', count: 2 })
    expect(snapshot.tags).toContainEqual({ name: 'article', count: 1 })
    expect(JSON.stringify(snapshot)).not.toContain('private')
    document.body.classList.add('new-section')
    expect((await collectSnapshot('doc')).classes).toContainEqual({ name: 'new-section', count: 1 })
  })

  it('skips cross-origin CSSOM errors', async () => {
    const forbidden = { get cssRules() { throw new DOMException('Denied', 'SecurityError') } }
    Object.defineProperty(document, 'styleSheets', { configurable: true, value: [forbidden] })
    try {
      expect((await collectSnapshot('doc')).customProperties).toContain('--inline')
    } finally {
      Reflect.deleteProperty(document, 'styleSheets')
    }
  })

  it('bounds time/size and marks partial results', async () => {
    const tree = document.createDocumentFragment()
    for (let i = 0; i < 10_010; i++) {
      const node = document.createElement('div')
      node.className = '測'.repeat(240) + i
      node.id = 'id' + i
      tree.appendChild(node)
    }
    document.body.appendChild(tree)
    const result = await collectSnapshot('doc')
    expect(result.truncated).toBe(true)
    expect(result.classes.length).toBeLessThanOrEqual(2_000)
    expect(result.ids.length).toBeLessThanOrEqual(1_000)
    expect(result.tags.find(({name}) => name === 'div')?.count ?? 0).toBeLessThan(10_000)
    expect(new TextEncoder().encode(JSON.stringify(result)).length).toBeLessThanOrEqual(512 * 1024)
  })

  it('aborts pending scans', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(collectSnapshot('doc', controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('selector generation', () => {
  it('escapes IDs and classes and handles duplicate IDs structurally', () => {
    expect(selectorFor(document.querySelector('article')!)).toEqual({selector: '#\\32 xl', fragile: false})
    const link = document.querySelector('a')!
    expect(selectorFor(link).selector).toContain('.md\\:hover')
    expect(document.querySelector(selectorFor(link).selector)).toBe(link)
    const button = document.querySelector('button')!
    const { selector, fragile } = selectorFor(button)
    expect(fragile).toBe(true)
    expect(Array.from(document.querySelectorAll(selector))).toEqual([button])
  })
  it('rejects detached and shadow elements', () => {
    const item = document.createElement('i')
    expect(() => selectorFor(item)).toThrow()
    document.body.attachShadow({ mode: 'open' }).appendChild(item)
    expect(() => selectorFor(item)).toThrow()
    document.body.replaceWith(document.createElement('body'))
  })
})

describe('picker lifecycle', () => {
  it('suppresses clicks and cleans up on success', () => {
    const done = vi.fn()
    const picker = new Picker(done, () => true)
    const button = document.querySelector('button')!
    const onClick = vi.fn()
    button.addEventListener('click', onClick)
    const before = document.querySelectorAll('*').length
    picker.start('session')
    expect(document.querySelectorAll('*')).toHaveLength(before + 1)
    button.click()
    expect(done).toHaveBeenCalledWith({sessionId: 'session', ...selectorFor(button)})
    expect(onClick).not.toHaveBeenCalled()
    expect(document.querySelectorAll('*')).toHaveLength(before)
    button.click()
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('cleans up sessions on Esc, timeout, pagehide and explicit matching cancellation', () => {
    vi.useFakeTimers()
    const done = vi.fn()
    const picker = new Picker(done)
    const before = document.querySelectorAll('*').length
    picker.start('one')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(done).toHaveBeenCalledWith({ sessionId: 'one' })
    picker.start('two')
    vi.advanceTimersByTime(60_000)
    expect(done).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'two' }))
    picker.start('three')
    window.dispatchEvent(new Event('pagehide'))
    picker.start('four')
    picker.cancel('other')
    expect(document.querySelectorAll('*')).toHaveLength(before + 1)
    picker.cancel('four')
    expect(document.querySelectorAll('*')).toHaveLength(before)
  })
})
