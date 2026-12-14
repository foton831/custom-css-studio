// @vitest-environment jsdom
import escape from 'css.escape'
import { describe, expect, it, vi } from 'vitest'
import type { DomSnapshot } from '../../src/shared/types'
import { completionsAt } from '../../src/sidepanel/autocomplete'

vi.stubGlobal('CSS', { escape })

const snapshot: DomSnapshot = {
  documentId: 'document',
  collectedAt: 0,
  tags: [{ name: 'article', count: 3 }],
  ids: [{ name: 'hero', count: 1 }, { name: '2xl', count: 3 }],
  classes: [
    { name: 'navbar', count: 1 },
    { name: 'nav-item', count: 5 },
    { name: 'skip-nav', count: 100 },
    { name: 'md:hover', count: 1 },
    { name: '中文.abc', count: 1 },
    { name: 'invalid\nname', count: 1 },
  ],
  customProperties: ['--primary-color', '--width'],
  truncated: false,
}

function suggest(source: string) {
  const pos = source.indexOf('|')
  const css = source.replace('|', '')
  return completionsAt(css, pos, snapshot).map(({ start, end, insertText }) =>
    css.slice(0, start) + insertText + css.slice(end))
}

describe('DOM completion alongside CSS IntelliSense', () => {
  it('uses the entire incomplete token, including suffix and sigil, and ranks prefix before frequency', () => {
    expect(suggest('.na|v {}')).toEqual(['.nav-item {}', '.navbar {}', '.skip-nav {}'])
    expect(suggest('ar|t, #hero {}')).toEqual(['article, #hero {}'])
    expect(suggest('#he|ro {}')).toEqual(['#hero {}'])
  })

  it('escapes identifiers without escaping the selector, including hex escape whitespace', () => {
    expect(suggest(':is(.md|, a)')).toEqual([':is(.md\\:hover, a)'])
    expect(suggest('.md\\:h|')).toEqual(['.md\\:hover'])
    expect(suggest('#2|')).toEqual(['#\\32 xl'])
    expect(suggest('#\\32 x|')).toEqual(['#\\32 xl'])
    expect(suggest('.中文|')).toEqual(['.中文\\.abc'])
    expect(suggest('.invalid|')).toEqual([])
  })

  it('recognizes nested rule selectors, selector lists, pseudo classes and @media', () => {
    expect(suggest('@media screen { .navbar:hover, #he| {} }')).toEqual([
      '@media screen { .navbar:hover, #hero {} }',
    ])
    expect(suggest('a { color: red; &:hover > #he| {} }')).toEqual(['a { color: red; &:hover > #hero {} }'])
    expect(suggest('a { article:hover #he| {} }')).toEqual(['a { article:hover #hero {} }'])
    expect(suggest('a { @media (width > 1px) { & .md| {} } }')).toEqual(['a { @media (width > 1px) { & .md\\:hover {} } }'])
  })

  it('inserts a custom property in a declaration or the first argument of var()', () => {
    expect(suggest('a { --pr|: red; }')).toEqual(['a { --primary-color: red; }'])
    expect(suggest('a { color: var(--pr|imary); }')).toEqual(['a { color: var(--primary-color); }'])
    expect(suggest('a { color: var(--pr| /* comment */); }')).toEqual(['a { color: var(--primary-color /* comment */); }'])
    expect(suggest('a { color: var( --pr|, blue); }')).toEqual(['a { color: var( --primary-color, blue); }'])
    expect(suggest('a { width: calc(2 * var(--w|)); }')).toEqual(['a { width: calc(2 * var(--width)); }'])
  })

  it.each([
    'a { color: #|fff; }', 'a { color:#he| }', 'a { x: url(#he|); }',
    '/* #he| */', '/* { .na|', 'a { content: ".na|" }', "a { content: 'a\\' .na|'; }",
    '[name=.na|]', 'a { background:var(--primary, #he|); }', 'a { font-size: .|2em; }',
    '@media (color: #he|) {}', 'a { color: var(--width, --pr|); }',
  ])('does not inject unrelated items in %s', (css) => expect(suggest(css)).toEqual([]))

  it('bounds results', () => {
    const classes = Array.from({ length: 150 }, (_, i) => ({ name: 'a' + i, count: i + 1 }))
    expect(completionsAt('.', 1, { ...snapshot, classes })).toHaveLength(100)
  })
})
