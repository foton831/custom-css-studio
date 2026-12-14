export type OriginKey = string

export interface SiteStyle {
  schemaVersion: 1
  origin: OriginKey
  css: string
  enabled: boolean
  revision: number
  updatedAt: number
}

export interface Draft {
  origin: OriginKey
  css: string
  baseRevision: number
  updatedAt: number
}

export interface SiteData {
  style: SiteStyle | null
  draft: Draft | null
}

export interface Settings {
  schemaVersion: 1
  theme: 'system' | 'light' | 'dark'
  fontSize: number
  wordWrap: boolean
  livePreview: boolean
  autoSaveCss: boolean
}

export interface Backup {
  schemaVersion: 1
  settings: Settings
  styles: SiteStyle[]
}

export interface DocumentTarget {
  tabId: number
  documentId: string
  origin: OriginKey
}

export interface AppliedStyle {
  target: DocumentTarget
  css: string
  cssOrigin: 'USER'
  kind: 'saved' | 'preview'
  revision: number
  previewOwner?: string
}

export interface DomToken {
  name: string
  count: number
}

export interface DomSnapshot {
  documentId: string
  collectedAt: number
  classes: DomToken[]
  ids: DomToken[]
  tags: DomToken[]
  customProperties: string[]
  truncated: boolean
}
