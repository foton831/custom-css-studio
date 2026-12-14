import { CSS_LIMIT } from './constants'
import { normalizeOrigin } from './origin'
import type { Draft, Settings, SiteStyle } from './types'

export function byteLength(value: string): number {
  return new TextEncoder().encode(value).length
}

/** Only accept plain objects with exactly the declared own keys. */
export function assertFields(value: unknown, fields: string[]): asserts value is Record<string, unknown> {
  if (
    typeof value !== 'object' || value === null ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    Object.keys(value).length !== fields.length ||
    !fields.every(field => Object.hasOwn(value, field))
  ) {
    throw new Error('Invalid data. Check the file format and schema version.')
  }
}

export function assertOrigin(origin: unknown): asserts origin is string {
  if (typeof origin !== 'string' || normalizeOrigin(origin) !== origin) {
    throw new Error('Expected a normalized HTTP or HTTPS origin.')
  }
}

export function assertCss(css: unknown): asserts css is string {
  if (typeof css !== 'string') throw new Error('Expected CSS text.')
  if (css.length > CSS_LIMIT || byteLength(css) > CSS_LIMIT) {
    throw new Error('CSS exceeds the 256 KiB UTF-8 limit.')
  }
}

export function assertRevision(revision: unknown): asserts revision is number {
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) {
    throw new Error('Invalid revision.')
  }
}

export function assertSettings(settings: unknown): asserts settings is Settings {
  assertFields(settings, ['schemaVersion', 'theme', 'fontSize', 'wordWrap', 'livePreview', 'autoSaveCss'])
  if (
    settings.schemaVersion !== 1 ||
    (settings.theme !== 'system' && settings.theme !== 'dark' && settings.theme !== 'light') ||
    typeof settings.fontSize !== 'number' || !Number.isInteger(settings.fontSize) ||
    settings.fontSize < 11 || settings.fontSize > 24 ||
    typeof settings.wordWrap !== 'boolean' || typeof settings.livePreview !== 'boolean' ||
    typeof settings.autoSaveCss !== 'boolean'
  ) {
    throw new Error('Invalid editor settings.')
  }
}

function assertContent(value: Record<string, unknown>): void {
  assertCss(value.css)
  assertOrigin(value.origin)
  if (typeof value.updatedAt !== 'number' || !Number.isSafeInteger(value.updatedAt) ||
      value.updatedAt < 0 || value.updatedAt > 8.64e15) {
    throw new Error('Invalid modification time.')
  }
}

export function assertStyle(style: unknown): asserts style is SiteStyle {
  assertFields(style, ['schemaVersion', 'origin', 'css', 'enabled', 'revision', 'updatedAt'])
  assertContent(style)
  assertRevision(style.revision)
  if (style.schemaVersion !== 1 || typeof style.enabled !== 'boolean' || style.revision === 0) {
    throw new Error('Invalid site rule.')
  }
}

export function assertDraft(draft: unknown): asserts draft is Draft {
  assertFields(draft, ['origin', 'css', 'baseRevision', 'updatedAt'])
  assertContent(draft)
  assertRevision(draft.baseRevision)
}
