import { describe, expect, it } from 'vitest'
import { BACKUP_LIMIT, CSS_LIMIT, DEFAULT_SETTINGS } from '../../src/shared/constants'
import { hostPattern, normalizeOrigin } from '../../src/shared/origin'
import { assertCss, assertDraft, assertOrigin, assertSettings, assertStyle } from '../../src/shared/validation'
import type { Backup, SiteStyle } from '../../src/shared/types'
import {
  cssFilename,
  decodeFile,
  hasExternalResources,
  parseBackup,
  stringifyBackup,
} from '../../src/storage/backup'

const style: SiteStyle = {
  schemaVersion: 1,
  origin: 'https://example.test:8080',
  css: '/* 雪 */\r\nbody { color: red }\n',
  enabled: true,
  updatedAt: 12,
  revision: 1,
}
const backup: Backup = { schemaVersion: 1, settings: { ...DEFAULT_SETTINGS }, styles: [style] }

describe('origin and permission scope', () => {
  it.each([
    ['https://EXAMPLE.test:443/a?q=1#c', 'https://example.test', 'https://example.test/*'],
    ['https://www.example.test/path', 'https://www.example.test', 'https://www.example.test/*'],
    ['http://localhost:3000/', 'http://localhost:3000', 'http://localhost/*'],
    ['http://127.0.0.1:99', 'http://127.0.0.1:99', 'http://127.0.0.1/*'],
    ['https://bücher.example:888', 'https://xn--bcher-kva.example:888', 'https://xn--bcher-kva.example/*'],
    ['http://[::1]:8080', 'http://[::1]:8080', 'http://[::1]/*'],
  ])('normalizes %s and separates rule from grant', (input, origin, pattern) => {
    expect(normalizeOrigin(input)).toBe(origin)
    expect(hostPattern(origin)).toBe(pattern)
  })

  it.each([
    'chrome://settings', 'chrome-extension://id/a', 'file:///foo', 'ftp://host',
    'about:blank', 'javascript:void 0', 'blob:https://example.test/x', 'https://*',
    'https://*.test', 'https://%2A.test', 'https://chromewebstore.google.com/detail/id',
    'https://chromewebstore.google.com./detail/id', 'https://chrome.google.com/webstore/detail/id',
    'not a URL',
  ])('rejects unsupported page or wildcard %s', (url) => {
    expect(() => hostPattern(url)).toThrow()
  })

  it('only accepts canonical origins as keys', () => {
    for (const origin of ['https://example.test/', 'http://user:pass@example.test', 'http://EXAMPLE.test', 4]) {
      expect(() => assertOrigin(origin)).toThrow()
    }
  })
})

describe('schema and byte limits', () => {
  it('enforces the UTF-8 CSS limit before storage', () => {
    const css = '💡'.repeat(CSS_LIMIT / 4)
    expect(() => assertCss(css)).not.toThrow()
    for (const input of [css + 'a', {}, 1, false, undefined]) {
      expect(() => assertCss(input)).toThrow()
    }
  })

  it('rejects malformed, inherited or unsupported records', () => {
    for (const change of [{ revision: -1 }, { revision: 0 }, { updatedAt: NaN }, { enabled: 1 }, { extra: 'x' }]) {
      expect(() => assertStyle({ ...style, ...change })).toThrow()
    }
    expect(() => assertStyle(Object.create(style))).toThrow()
    expect(() => assertDraft({ origin: style.origin, css: '', updatedAt: 1, baseRevision: 0.1 })).toThrow()
    for (const change of [{ fontSize: 10 }, { fontSize: 25 }, { theme: 'blue' }, { livePreview: 'yes' }]) {
      expect(() => assertSettings({ ...DEFAULT_SETTINGS, ...change })).toThrow()
    }
  })
})

describe('backup import and export', () => {
  it('round-trips Unicode and line endings, and only emits safe filenames', async () => {
    const file = new File([style.css], 'x.css')
    expect(await decodeFile(file, CSS_LIMIT)).toBe(style.css)
    expect(parseBackup(stringifyBackup(backup))).toEqual(backup)
    expect(cssFilename(style.origin)).toMatch(/^[a-z0-9._-]+\.css$/i)
  })

  it('rejects malformed or oversized files before import', async () => {
    await expect(decodeFile(new File([new Uint8Array([0xff])], 'bad.css'), CSS_LIMIT)).rejects.toThrow()
    await expect(decodeFile(new File(['💡'], 'x.css'), 3)).rejects.toThrow()
    expect(() => parseBackup(' '.repeat(BACKUP_LIMIT) + '{}')).toThrow(/MiB/)
    const oversized = { ...backup, styles: Array.from({ length: 16 }, (_, i) =>
      ({ ...style, css: 'x'.repeat(CSS_LIMIT), origin: 'https://example.test:' + (9000 + i) })) }
    expect(() => stringifyBackup(oversized)).toThrow(/MiB/)
  })

  it('rejects injected keys, duplicate sites and unknown schemas', () => {
    const json = JSON.stringify(backup)
    for (const invalid of [
      '{', 'null', '[]',
      json.replace('"settings":{', '"settings":{"__proto__":{},'),
      json.replace('"css":', '"constructor":{}, "css":'),
      JSON.stringify({ ...backup, prototype: {} }),
      JSON.stringify({ ...backup, schemaVersion: 2 }),
      JSON.stringify({ ...backup, styles: [style, style] }),
    ]) {
      expect(() => parseBackup(invalid)).toThrow()
    }
  })

  it('warns about external resources on best-effort basis', () => {
    for (const css of ['@IMPORT "theme.css";', 'a{background:URL(//cdn.test/a)}', '@font-face{}']) {
      expect(hasExternalResources(css)).toBe(true)
    }
    expect(hasExternalResources(style.css)).toBe(false)
  })
})
