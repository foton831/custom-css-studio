import type { DomSnapshot } from '../shared/types'

export const limits = {
  nodes: 10_000, classes: 2_000, ids: 1_000, tags: 200, customProperties: 1_000,
  bytes: 512 * 1024, workMs: 150,
} as const

export function isName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256
    && !/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(value)
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function isDomSnapshot(value: unknown, documentId: string): value is DomSnapshot {
  if (!record(value) || Object.keys(value).length !== 7 || value.documentId !== documentId ||
      !Number.isSafeInteger(value.collectedAt) || typeof value.truncated !== 'boolean') return false
  for (const key of ['classes', 'ids', 'tags'] as const) {
    const list: unknown = value[key]
    if (!Array.isArray(list) || list.length > limits[key] || !list.every((item: unknown) =>
      record(item) && Object.keys(item).length === 2 && isName(item.name)
        && typeof item.count === 'number' && Number.isSafeInteger(item.count)
        && item.count > 0 && item.count <= limits.nodes
    )) return false
  }
  const names: unknown = value.customProperties
  return Array.isArray(names) && names.length <= limits.customProperties
    && names.every((name: unknown) => isName(name) && name.startsWith('--') && name.length > 2)
    && new TextEncoder().encode(JSON.stringify(value)).length <= limits.bytes
}
