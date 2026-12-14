import { isName } from './dom-data'

export interface Selection {
  selector: string
  fragile: boolean
}

function unique(selector: string, element: Element): boolean {
  if (selector.length > 2048) return false
  try {
    const matches = document.querySelectorAll(selector)
    return matches.length === 1 && matches[0] === element
  } catch {
    return false
  }
}

function simpleSelector(element: Element): string {
  if (!isName(element.localName)) throw new Error('Unsupported element name.')
  let selector = CSS.escape(element.localName)
  const classes = element.classList
  if (classes instanceof DOMTokenList) {
    for (let i = 0; i < Math.min(classes.length, 4); i++) {
      const name = classes.item(i)
      if (isName(name)) selector += '.' + CSS.escape(name)
    }
  }
  return selector
}

function position(element: Element): string {
  let index = 1
  let visited = 0
  for (let node = element.previousElementSibling; node; node = node.previousElementSibling) {
    if (++visited > 10_000) throw new Error('Too many siblings for a reliable selector.')
    if (node.localName === element.localName && node.namespaceURI === element.namespaceURI) index++
  }
  return CSS.escape(element.localName) + ':nth-of-type(' + index + ')'
}

export function selectorFor(element: Element): Selection {
  if (element.getRootNode() !== document) throw new Error('Pick an element in the main document.')
  if (isName(element.id)) {
    const selector = '#' + CSS.escape(element.id)
    if (unique(selector, element)) return { selector, fragile: false }
  }
  const simple = simpleSelector(element)
  if (unique(simple, element)) return { selector: simple, fragile: false }

  let chain = position(element)
  if (unique(chain, element)) return { selector: chain, fragile: true }
  let parent = element.parentElement
  for (let depth = 1; parent && depth < 8; depth++, parent = parent.parentElement) {
    const suffix = ' > ' + chain
    if (isName(parent.id)) {
      const anchored = '#' + CSS.escape(parent.id) + suffix
      if (unique(anchored, element)) return { selector: anchored, fragile: true }
    }
    const named = simpleSelector(parent) + suffix
    if (unique(named, element)) return { selector: named, fragile: true }
    chain = position(parent) + suffix
    if (unique(chain, element)) return { selector: chain, fragile: true }
  }
  throw new Error('Could not generate a unique selector. Pick a different element.')
}
