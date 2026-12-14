import type { DomSnapshot, DomToken } from '../shared/types'
import { isName, limits } from './dom-data'

export const pickerOverlays = new WeakSet<Element>()

// Use one budget for the tree, CSSOM and computed styles. Reserve the envelope
// and the maximum serialized count up front, so incrementing never overruns it.
class Collector {
  readonly snapshot: DomSnapshot
  private readonly tokens = {
    classes: new Map<string, DomToken>(),
    ids: new Map<string, DomToken>(),
    tags: new Map<string, DomToken>(),
  }
  private readonly properties = new Set<string>()
  private readonly encoder = new TextEncoder()
  private remaining: number

  constructor(documentId: string) {
    this.snapshot = {
      documentId, collectedAt: Date.now(), tags: [], ids: [], classes: [],
      customProperties: [], truncated: false,
    }
    this.remaining = limits.bytes - this.encoder.encode(JSON.stringify(this.snapshot)).length
  }

  private reserve(item: string | DomToken): boolean {
    const bytes = this.encoder.encode(JSON.stringify(item)).length + 1
    if (bytes > this.remaining) {
      this.snapshot.truncated = true
      return false
    }
    this.remaining -= bytes
    return true
  }

  private token(key: keyof Collector['tokens'], name: string) {
    if (!isName(name)) return
    const entries = this.tokens[key]
    const existing = entries.get(name)
    if (existing) {
      existing.count++
    } else if (entries.size >= limits[key]) {
      this.snapshot.truncated = true
    } else if (this.reserve({ name, count: limits.nodes })) {
      const entry = { name, count: 1 }
      this.snapshot[key].push(entry)
      entries.set(name, entry)
    }
  }

  private property(name: string) {
    if (!isName(name) || !name.startsWith('--') || name.length < 3 || this.properties.has(name)) return
    if (this.properties.size >= limits.customProperties) {
      this.snapshot.truncated = true
    } else if (this.reserve(name)) {
      this.properties.add(name)
      this.snapshot.customProperties.push(name)
    }
  }

  private *declarations(style: CSSStyleDeclaration) {
    for (let i = 0; i < style.length; i++) {
      this.property(style.item(i))
      if (i % 32 === 31) yield
    }
  }

  private *rules(owner: CSSStyleSheet | CSSGroupingRule, depth = 0): Generator<void> {
    if (depth > 8) {
      this.snapshot.truncated = true
      return
    }
    // A cross-origin stylesheet's rules may throw even when its link is visible.
    let rules: CSSRuleList
    try {
      rules = owner.cssRules
    } catch {
      return
    }
    for (let i = 0; i < rules.length; i++) {
      const rule = rules.item(i)
      if (!rule) continue
      if ('style' in rule && rule.style instanceof CSSStyleDeclaration) yield* this.declarations(rule.style)
      if (typeof CSSPropertyRule !== 'undefined' && rule instanceof CSSPropertyRule) this.property(rule.name)
      if ('cssRules' in rule) yield* this.rules(rule as CSSGroupingRule, depth + 1)
      yield
    }
  }

  *scan(selected?: Element) {
    for (const element of [document.documentElement, selected]) {
      if (element?.isConnected && Node.prototype.getRootNode.call(element) === document) {
        yield* this.declarations(getComputedStyle(element))
      }
      yield
    }
    for (let i = 0; i < document.styleSheets.length; i++) {
      const sheet = document.styleSheets[i]
      if (sheet) yield* this.rules(sheet)
      yield
    }
    const walker = document.createTreeWalker(document, NodeFilter.SHOW_ELEMENT)
    let visited = 0
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (++visited > limits.nodes) {
        this.snapshot.truncated = true
        break
      }
      if (!(node instanceof Element) || pickerOverlays.has(node)) continue
      this.token('tags', node.localName)
      this.token('ids', node.id)
      // Avoid parsing an unbounded class list in one synchronous DOM call.
      if ((Element.prototype.getAttribute.call(node, 'class')?.length ?? 0) <= 64 * 1024) {
        const classes = node.classList
        if (classes instanceof DOMTokenList) {
          for (let i = 0; i < classes.length; i++) {
            this.token('classes', classes.item(i) ?? '')
            if (i % 32 === 31) yield
          }
        }
      } else {
        this.snapshot.truncated = true
      }
      if ('style' in node && node.style instanceof CSSStyleDeclaration) yield* this.declarations(node.style)
      yield
    }
  }
}

export async function collectSnapshot(documentId: string, signal?: AbortSignal, selected?: Element): Promise<DomSnapshot> {
  signal?.throwIfAborted()
  const collector = new Collector(documentId)
  let remaining: number = limits.workMs
  let started = performance.now()
  const steps = collector.scan(selected)
  while (!steps.next().done) {
    const elapsed = performance.now() - started
    if (elapsed >= remaining) {
      collector.snapshot.truncated = true
      break
    }
    if (elapsed >= 7) {
      remaining -= elapsed
      await new Promise<void>(resolve => setTimeout(resolve, 0))
      signal?.throwIfAborted()
      started = performance.now()
    }
  }
  return collector.snapshot
}
