import { hostPattern, normalizeOrigin } from '../shared/origin'
import type { DocumentTarget } from '../shared/types'
import { record } from '../shared/messages'

export async function allowed(origin: string) {
  return chrome.permissions.contains({ origins: [hostPattern(origin)] })
}
export async function requireGrant(origin: string) {
  if (!await allowed(origin)) throw new Error('Site access required. Grant access and retry.')
}
export function pageOrigin(url?: string) {
  try { return url ? normalizeOrigin(url) : undefined } catch { return undefined }
}

export async function patterns() {
  const { origins = [] } = await chrome.permissions.getAll()
  return origins.filter(p => {
    try { return !p.includes('://*.') && hostPattern(p) === p } catch { return false }
  })
}
async function scriptId(pattern: string) {
  const data = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pattern))
  return 'site-' + Array.from(new Uint8Array(data), b => b.toString(16).padStart(2, '0')).join('')
}
export async function syncRegistry() {
  const desired = await Promise.all((await patterns()).map(async match => ({
    id: await scriptId(match), matches: [match], js: ['content.js'],
    runAt: 'document_start' as const, allFrames: false, world: 'ISOLATED' as const, persistAcrossSessions: true,
  })))
  const scripts = await chrome.scripting.getRegisteredContentScripts()
  const ids = scripts.filter(s => !desired.some(d => d.id === s.id && s.matches?.length === 1 &&
    s.matches[0] === d.matches[0] && s.js?.join('') === 'content.js' && !s.allFrames &&
    s.world === 'ISOLATED' && s.runAt === d.runAt && s.persistAcrossSessions)).map(s => s.id)
  if (ids.length) await chrome.scripting.unregisterContentScripts({ ids })
  const add = desired.filter(d => !scripts.some(s => s.id === d.id && !ids.includes(s.id)))
  // Chrome rejects the entire batch if a single registration is invalid.
  // Keep the remaining exact hosts and let the affected site's UI retry.
  const failed = new Set<string>()
  if (add.length) {
    try { await chrome.scripting.registerContentScripts(add) }
    catch {
      for (const script of add) {
        try { await chrome.scripting.registerContentScripts([script]) }
        catch { failed.add(script.matches[0]) }
      }
    }
  }
  return failed
}

export async function content(target: DocumentTarget, type: 'PING' | 'PICK_START' | 'PICK_CANCEL' | 'DOM_CONTEXT' | 'STOP',
  payload: Record<string, string> = {}): Promise<unknown> {
  const reply: unknown = await chrome.tabs.sendMessage(target.tabId,
    { v: 1, type, requestId: crypto.randomUUID(), payload }, { documentId: target.documentId })
  if (!record(reply) || reply.ok !== true) throw new Error('Page request failed. Reload the page and retry.')
  return reply.data
}

export async function validate(target: DocumentTarget, active = false) {
  const tab = await chrome.tabs.get(target.tabId)
  if ((active && !tab.active) || pageOrigin(tab.url) !== target.origin) throw new Error('The active page changed.')
  await requireGrant(target.origin)
  const pong = await content(target, 'PING')
  if (!record(pong) || pong.origin !== target.origin) throw new Error('The page changed. Retry on the current document.')
}

export async function connectDocument(tabId: number, origin: string): Promise<DocumentTarget> {
  if (pageOrigin((await chrome.tabs.get(tabId)).url) !== origin) throw new Error('Page changed while connecting.')
  await requireGrant(origin)
  const [result] = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [0] }, files: ['content.js'], world: 'ISOLATED', injectImmediately: true,
  })
  if (!result?.documentId || result.frameId !== 0) throw new Error('Could not identify the main document.')
  const target = { tabId, documentId: result.documentId, origin }
  await validate(target)
  return target
}
