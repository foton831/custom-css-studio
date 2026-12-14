import type { Settings } from './types'

export const CSS_LIMIT = 256 * 1024
export const BACKUP_LIMIT = 4 * 1024 * 1024
export const STORAGE_LIMIT = 8 * 1024 * 1024

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  schemaVersion: 1,
  theme: 'system',
  fontSize: 14,
  wordWrap: true,
  livePreview: true,
  autoSaveCss: false,
})
