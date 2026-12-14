import type { Settings } from '../shared/types'
import { DEFAULT_SETTINGS } from '../shared/constants'
import { input, select } from './ui'

export function settingsControls(configure: (settings: Settings, dark: boolean) => void,
  change: (settings: Settings, previous: Settings) => void) {
  const dark = matchMedia('(prefers-color-scheme: dark)')
  let current: Settings = DEFAULT_SETTINGS
  const font = select('font')
  for (let size = 11; size <= 24; size++) font.add(new Option(size + ' px', String(size)))
  const checks = {
    live: 'livePreview', 'preview-setting': 'livePreview', auto: 'autoSaveCss',
    'autosave-setting': 'autoSaveCss', wrap: 'wordWrap',
  } as const
  function render(next: Settings) {
    current = next
    const night = next.theme === 'dark' || (next.theme === 'system' && dark.matches)
    document.documentElement.classList.toggle('dark', night)
    select('theme').value = next.theme
    font.value = String(next.fontSize)
    for (const [id, key] of Object.entries(checks)) input(id).checked = next[key]
    configure(next, night)
  }
  function update(patch: Partial<Settings>) {
    const previous = current
    render({ ...current, ...patch })
    change(current, previous)
  }
  select('theme').onchange = () => update({ theme: select('theme').value as Settings['theme'] })
  font.onchange = () => update({ fontSize: Number(font.value) })
  for (const [id, key] of Object.entries(checks))
    input(id).onchange = () => update({ [key]: input(id).checked })
  dark.addEventListener('change', () => render(current))
  render(current)
  return { render, get value() { return current } }
}
