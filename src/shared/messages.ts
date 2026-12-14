import type { Backup, DocumentTarget, DomSnapshot, Settings, SiteData, SiteStyle } from './types'
import { assertCss, assertFields, assertOrigin, assertRevision, assertSettings } from './validation'
import { stringifyBackup } from '../storage/backup'

export interface Application {
  count: number
  failure?: string
}
export type Context =
  | { state: 'unknown' | 'blocked' }
  | { state: 'grant'; origin: string; pattern: string }
  | ({ state: 'ready'; target: DocumentTarget; failure?: string } & SiteData)
export interface ManagedSite {
  origin: string
  style: SiteStyle | null
  granted: boolean
}
interface Bound { target: DocumentTarget }
interface Version { origin: string; revision: number }
interface Change extends Bound { revision: number }
type Empty = Record<string, never>
interface Operations {
  GET_CONTEXT: [{ tabId: number; windowId: number }, Context]
  GRANT_SYNC: [{ origin: string }, null]
  GET_SETTINGS: [Empty, Settings]
  SETTINGS: [{ settings: Settings }, null]
  PREVIEW: [Change & { css: string; sequence: number }, null]
  SAVE_DRAFT: [Change & { css: string }, null]
  SAVE: [Change & { css: string }, { style: SiteStyle; applied: Application }]
  REVERT: [Change, null]
  LATEST: [Bound, SiteData]
  END_PREVIEW: [Bound, null]
  TOGGLE: [Version & { enabled: boolean }, { style: SiteStyle; applied: Application }]
  DELETE: [Version, Application]
  REVOKE: [{ origin: string }, null]
  LIST: [Empty, ManagedSite[]]
  BACKUP: [Empty, Backup]
  RESTORE: [{ backup: Backup; mode: 'merge' | 'replace'; expected: Version[] }, Application]
  DOM_CONTEXT: [Bound, DomSnapshot]
  PICK_START: [Bound & { sessionId: string }, null]
  PICK_CANCEL: [Bound & { sessionId: string }, null]
}
export type Command = keyof Operations
export type Input<K extends Command> = Operations[K][0]
export type Output<K extends Command> = Operations[K][1]
export type Request = { [K in Command]: { v: 1; type: K; requestId: string; payload: Input<K> } }[Command]
export type Pick = { sessionId: string; selector?: string; fragile?: boolean; error?: string }
export type Notice =
  | { event: 'REFRESH'; warning?: string }
  | { event: 'CHANGED'; origin: string }
  | { event: 'PICK_RESULT'; target: DocumentTarget; result: Pick }

export function record(input: unknown): input is Record<string, unknown> {
  return typeof input === 'object' && !!input && !Array.isArray(input)
}
export function identifier(input: unknown): input is string {
  return typeof input === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(input)
}
export function same(a: DocumentTarget | undefined, b: DocumentTarget) {
  return a?.documentId === b.documentId && a.tabId === b.tabId && a.origin === b.origin
}
export function assertTarget(input: unknown): asserts input is DocumentTarget {
  assertFields(input, ['origin', 'tabId', 'documentId'])
  assertOrigin(input.origin)
  assertRevision(input.tabId)
  if (!identifier(input.documentId)) throw new Error('Invalid document.')
}
export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : 'Unexpected error. Please retry.'
}

const keys = {
  GET_CONTEXT: ['tabId', 'windowId'], GRANT_SYNC: ['origin'], GET_SETTINGS: [], SETTINGS: ['settings'],
  PREVIEW: ['target', 'css', 'revision', 'sequence'], SAVE_DRAFT: ['target', 'css', 'revision'],
  SAVE: ['target', 'css', 'revision'], REVERT: ['target', 'revision'], LATEST: ['target'], END_PREVIEW: ['target'],
  TOGGLE: ['origin', 'revision', 'enabled'], DELETE: ['origin', 'revision'], REVOKE: ['origin'],
  LIST: [], BACKUP: [], RESTORE: ['backup', 'mode', 'expected'], DOM_CONTEXT: ['target'],
  PICK_START: ['target', 'sessionId'], PICK_CANCEL: ['target', 'sessionId'],
} satisfies Record<Command, string[]>

export function parseRequest(value: unknown): Request {
  assertFields(value, ['v', 'requestId', 'type', 'payload'])
  if (value.v !== 1 || !identifier(value.requestId) || typeof value.type !== 'string' || !Object.hasOwn(keys, value.type))
    throw new Error('Invalid panel request.')
  const p = value.payload
  const fields = keys[value.type as Command]
  assertFields(p, fields)
  for (const key of fields) {
    switch (key) {
      case 'tabId': case 'windowId': case 'revision': case 'sequence': assertRevision(p[key]); break
      case 'origin': assertOrigin(p.origin); break
      case 'target': assertTarget(p.target); break
      case 'css': assertCss(p.css); break
      case 'settings': assertSettings(p.settings); break
      case 'enabled': if (typeof p.enabled !== 'boolean') throw new Error('Invalid switch.'); break
      case 'sessionId': if (!identifier(p.sessionId)) throw new Error('Invalid picker session.'); break
      case 'backup': stringifyBackup(p.backup as Backup); break
      case 'mode': if (p.mode !== 'merge' && p.mode !== 'replace') throw new Error('Invalid restore mode.'); break
      case 'expected':
        if (!Array.isArray(p.expected)) throw new Error('Invalid version list.')
        for (const version of p.expected) {
          assertFields(version, ['origin', 'revision'])
          assertOrigin(version.origin)
          assertRevision(version.revision)
        }
    }
  }
  return value as Request
}
