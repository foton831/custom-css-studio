import { BACKUP_LIMIT } from '../shared/constants'
import type { Backup } from '../shared/types'
import { assertFields, assertOrigin, assertSettings, assertStyle, byteLength } from '../shared/validation'

function checkSize(json: string): void {
  if (json.length > BACKUP_LIMIT || byteLength(json) > BACKUP_LIMIT) {
    throw new Error('Backup exceeds the 4 MiB limit.')
  }
}

export function assertBackup(backup: unknown): asserts backup is Backup {
  assertFields(backup, ['schemaVersion', 'settings', 'styles'])
  if (backup.schemaVersion !== 1 || !Array.isArray(backup.styles)) {
    throw new Error('Unsupported backup format.')
  }
  assertSettings(backup.settings)
  const origins = new Set<string>()
  for (const style of backup.styles) {
    assertStyle(style)
    if (origins.has(style.origin)) throw new Error('Duplicate site in this backup.')
    origins.add(style.origin)
  }
}

export function parseBackup(json: string): Backup {
  checkSize(json)
  let backup: unknown
  try {
    backup = JSON.parse(json)
  } catch {
    throw new Error('Could not read the backup. Choose a valid JSON file.')
  }
  assertBackup(backup)
  return backup
}

export function stringifyBackup(backup: Backup): string {
  assertBackup(backup)
  const json = JSON.stringify(backup)
  checkSize(json)
  return json
}

export function cssFilename(origin: string): string {
  assertOrigin(origin)
  return 'css-' + origin.replace(/[^a-z0-9._-]+/gi, '-').slice(0, 150) + '.css'
}

/** A warning heuristic only. CSS escapes, indirect references and imports can evade it. */
export function hasExternalResources(css: string): boolean {
  return /@(?:import|font-face)\b|\b(?:url|image|image-set|src)\s*\(/i.test(css)
}

export async function decodeFile(file: File, maxBytes: number): Promise<string> {
  if (file.size > maxBytes) {
    throw new Error('File exceeds the ' + (maxBytes === BACKUP_LIMIT ? '4 MiB' : '256 KiB') + ' limit.')
  }
  const data = await file.arrayBuffer()
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    throw new Error('Choose a UTF-8 text file.')
  }
}
