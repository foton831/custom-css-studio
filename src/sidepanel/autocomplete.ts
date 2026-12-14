import type * as Monaco from 'monaco-editor/editor'
import { isName } from '../content/dom-data'
import type { DomSnapshot } from '../shared/types'

type Kind = 'classes' | 'ids' | 'tags' | 'customProperties'
type Query = { kind: Kind; start: number; end: number; prefix: string; close?: boolean }
type Candidate = {
  kind: Kind
  start: number
  end: number
  insertText: string
  label: string
  filterText: string
}

// CSS escapes, including the space terminating a hex escape, are part of
// an identifier. Keep comments and strings opaque, even while incomplete.
const tokens = /\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\])*"?|'(?:\\[\s\S]|[^'\\])*'?|[.@#]?(?:[\w\-\u0080-\u{10ffff}]|\\(?:[a-fA-F0-9]{1,6}[ \t]?|[^\r\n\f]))+|\s+|./gu
const groupRule = /^@(media|supports|container|scope|layer|starting-style|document|(?:-webkit-)?keyframes)$/i
const propertyName = /^[\w\-\u0080-\u{10ffff}]+$/u

// "article:hover" in a nested rule and "property:value" have the same
// shape up to the colon. Only infer a nested selector with a block ahead.
function hasRuleBlock(css: string, start: number) {
  for (const [token] of css.slice(start).matchAll(tokens)) {
    if (token === '{') return true
    if (token === ';' || token === '}') return false
  }
  return false
}

/** Conservative context for unfinished CSS. Monaco owns full CSS parsing. */
function contextAt(css: string, offset: number): Query | undefined {
  const declarationBlocks = [false]
  const calls: { name: string; start: number }[] = []
  let attribute = 0
  let first = ''
  let previous = ''
  let parts = 0
  let value = false
  let start = offset
  let end = offset

  for (const match of css.matchAll(tokens)) {
    const token = match[0]
    const after = match.index + token.length
    if (match.index >= offset) break
    const comment = token.startsWith('/*')
    const string = token[0] === '"' || token[0] === "'"
    if (comment || string) {
      if (after > offset || (after === offset &&
        (comment ? !token.endsWith('*/') : token.length === 1 || !token.endsWith(token[0])))) return
      if (comment) continue
    } else if (after >= offset && /^[.#\\\w\-\u0080-\u{10ffff}]/u.test(token)) {
      start = match.index
      end = after
      break
    } else if (after > offset) {
      if (!/^\s/.test(token)) return
      break
    }
    if (/^\s/.test(token)) {
      previous = ''
      continue
    }

    if (token === '[') attribute++
    if (token === ']') attribute = Math.max(0, attribute - 1)
    if (token === '(') calls.push({ name: previous.toLowerCase(), start: after })
    if (token === ')') calls.pop()
    if (!attribute && !calls.length) {
      if (token === '{' || token === '}' || token === ';') {
        if (token === '{') declarationBlocks.push(!groupRule.test(first) || !!declarationBlocks.at(-1))
        if (token === '}' && declarationBlocks.length > 1) declarationBlocks.pop()
        value = false
        parts = 0
        first = previous = ''
        continue
      }
      if (token === ':' && declarationBlocks.at(-1) && parts === 1 && propertyName.test(first)) {
        value = true
      }
    }
    if (!parts++) first = token
    previous = token
  }

  if (attribute || first.startsWith('@')) return
  const prefix = css.slice(start, offset)
  const call = calls.at(-1)
  if (value && (call || first.startsWith('--') || !hasRuleBlock(css, end))) {
    if (call?.name === 'var' && !css.slice(call.start, start).trim() &&
        (!prefix || prefix.startsWith('-'))) {
      if (!prefix && /^--/.test(css.slice(end))) return
      return { kind: 'customProperties', start, end, prefix, close: /^\s*(?:$|[;}])/.test(css.slice(end)) }
    }
    return
  }
  if (!prefix) return
  if (declarationBlocks.at(-1) && !parts && prefix.startsWith('--')) {
    return { kind: 'customProperties', start, end, prefix }
  }
  if (call && !/^(?:not|is|has|where|host|host-context)$/.test(call.name)) return
  if (prefix[0] === '.') return { kind: 'classes', start, end, prefix }
  if (prefix[0] === '#') return { kind: 'ids', start, end, prefix }
  if (previous === ':' || prefix.startsWith('-') || /^\d/.test(prefix)) return
  // A bare identifier in a rule usually starts a property. Offer tags only
  // when a nested selector is unambiguous (e.g. after "& >" or before "{").
  if (declarationBlocks.at(-1) && !parts && !/^\s*\{/.test(css.slice(end))) return
  return { kind: 'tags', start, end, prefix }
}

export function completionsAt(css: string, offset: number, snapshot: DomSnapshot): Candidate[] {
  const query = contextAt(css, offset)
  if (!query) return []
  const { kind, start, end, prefix, close } = query
  const mark = kind === 'classes' ? '.' : kind === 'ids' ? '#' : ''
  const search = prefix.slice(mark.length).toLowerCase()
  const entries = kind === 'customProperties'
    ? snapshot.customProperties.map(name => ({ name, count: 1 }))
    : snapshot[kind]
  const matches: { name: string; count: number; index: number }[] = []
  for (const { name, count } of entries) {
    if (!isName(name)) continue
    const index = (search.includes('\\') ? CSS.escape(name) : name).toLowerCase().indexOf(search)
    if (index >= 0) matches.push({ name, count, index })
  }
  matches.sort((a, b) => Number(a.index > 0) - Number(b.index > 0)
    || b.count - a.count || a.name.localeCompare(b.name))
  return matches.slice(0, 100).map(({ name }) => ({
    kind, start, end,
    label: mark + name,
    filterText: mark + (search.includes('\\') ? CSS.escape(name) : name),
    insertText: mark + CSS.escape(name) + (close ? ')' : ''),
  }))
}

export function registerAutocomplete(
  monaco: typeof Monaco,
  getSnapshot: () => DomSnapshot | undefined,
): Monaco.IDisposable {
  const kinds = monaco.languages.CompletionItemKind
  const metadata = {
    classes: [kinds.Class, 'Page class'],
    ids: [kinds.Field, 'Page ID'],
    tags: [kinds.Keyword, 'Page element'],
    customProperties: [kinds.Variable, 'Page CSS variable'],
  } as const
  return monaco.languages.registerCompletionItemProvider('css', {
    triggerCharacters: ['.', '#', '-', '('],
    provideCompletionItems(model, position, _, cancellation) {
      const snapshot = getSnapshot()
      if (!snapshot || cancellation.isCancellationRequested) return
      const matches = completionsAt(model.getValue(), model.getOffsetAt(position), snapshot)
      return {
        incomplete: matches.length === 100,
        suggestions: matches.map(({ start, end, kind, ...item }, rank) => ({
          ...item,
          kind: metadata[kind][0],
          detail: metadata[kind][1],
          sortText: '0' + rank.toString().padStart(3, '0'),
          range: monaco.Range.fromPositions(model.getPositionAt(start), model.getPositionAt(end)),
        })),
      }
    },
  })
}
