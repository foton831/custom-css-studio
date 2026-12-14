import { describe, expect, it } from 'vitest'
import { CSS_LIMIT, DEFAULT_SETTINGS } from '../../src/shared/constants'
import { assertTarget, identifier, parseRequest, same } from '../../src/shared/messages'

const target = { tabId: 7, documentId: 'document-1', origin: 'https://example.test:7443' }
const preview = { target, css: 'p { color: red }', revision: 1, sequence: 3 }

function request(type: string, payload: unknown) {
  return { v: 1, requestId: 'panel_1', type, payload }
}

describe('DocumentTarget', () => {
  it('requires a match on document, tab and exact origin', () => {
    expect(same(target, { ...target })).toBe(true)
    expect(same(undefined, target)).toBe(false)
    expect(same(target, { ...target, documentId: 'document-2' })).toBe(false)
    expect(same(target, { ...target, tabId: 8 })).toBe(false)
    expect(same(target, { ...target, origin: 'https://example.test' })).toBe(false)
  })

  it('rejects absent IDs, ambiguous targets and invalid tab numbers', () => {
    for (const bad of [
      undefined, null, [], {}, Object.create(target), { ...target, frameId: 0 },
      { ...target, documentId: '' }, { ...target, documentId: '*' }, { ...target, documentId: 123 },
      { ...target, tabId: -1 }, { ...target, tabId: 1.5 }, { ...target, tabId: '7' },
    ]) expect(() => assertTarget(bad)).toThrow()
  })

  it.each([
    '<all_urls>', 'https://*/*', 'https://*.example.test', 'http://example.test/*',
    'https://example.test/', 'https://example.test:443', 'https://EXAMPLE.test',
    'https://user:pass@example.test', 'chrome://settings', 'file:///local', 'https://chromewebstore.google.com',
  ])('rejects %s as panel grant or target origin', origin => {
    expect(() => parseRequest(request('GRANT_SYNC', { origin }))).toThrow()
    expect(() => parseRequest(request('DOM_CONTEXT', { target: { ...target, origin } }))).toThrow()
  })
})

describe('panel request boundary', () => {
  it('accepts versioned requests with exact fields', () => {
    const message = request('PREVIEW', preview)
    expect(parseRequest(message)).toEqual(message)
    expect(parseRequest(request('SAVE', { target, css: '', revision: 0 })).type).toBe('SAVE')
    expect(identifier('a'.repeat(128))).toBe(true)
  })

  it('rejects unknown and prototype keys, content commands and malformed envelopes', () => {
    const valid = request('LIST', {})
    for (const message of [
      { ...valid, v: 2 }, { ...valid, v: '1' }, { ...valid, extra: true },
      { ...valid, requestId: 'a'.repeat(129) }, { ...valid, requestId: 'bad\nid' },
      request('__proto__', {}), request('constructor', {}), request('DOC_READY', {}),
      request('LIST', null), request('LIST', JSON.parse('{"__proto__":{}}')),
      request('GET_CONTEXT', { tabId: 1 }), request('BACKUP', { includeDrafts: true }),
    ]) expect(() => parseRequest(message)).toThrow()
  })

  it('checks mutation bounds and permission-related inputs', () => {
    for (const payload of [
      { ...preview, css: null }, { ...preview, css: 'é'.repeat(CSS_LIMIT / 2 + 1) },
      { ...preview, sequence: Number.NaN }, { ...preview, sequence: Number.MAX_SAFE_INTEGER + 1 },
      { ...preview, revision: -1 }, { ...preview, revision: '1' }, { ...preview, origin: target.origin },
    ]) expect(() => parseRequest(request('PREVIEW', payload))).toThrow()
    expect(() => parseRequest(request('PICK_START', { target, sessionId: 'a/b' }))).toThrow()
    expect(() => parseRequest(request('TOGGLE', { origin: target.origin, enabled: 1, revision: 1 }))).toThrow()
    expect(() => parseRequest(request('SETTINGS', { settings: { ...DEFAULT_SETTINGS, fontSize: 1 } }))).toThrow()
  })

  it('validates restore schema, mode and expected revisions independently', () => {
    const backup = { settings: DEFAULT_SETTINGS, schemaVersion: 1, styles: [] }
    const restore = { mode: 'merge', backup, expected: [{ origin: target.origin, revision: 1 }] }
    expect(parseRequest(request('RESTORE', restore)).type).toBe('RESTORE')
    for (const payload of [
      { ...restore, mode: 'overwrite' }, { ...restore, backup: { ...backup, schemaVersion: 2 } },
      { ...restore, expected: {} }, { ...restore, expected: [{ origin: target.origin, revision: -1 }] },
      { ...restore, expected: [{ origin: 'http://*/*', revision: 1 }] },
    ]) expect(() => parseRequest(request('RESTORE', payload))).toThrow()
  })
})
