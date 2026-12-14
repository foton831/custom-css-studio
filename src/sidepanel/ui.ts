export const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
export const button = (id: string) => byId<HTMLButtonElement>(id)
export const input = (id: string) => byId<HTMLInputElement>(id)
export const select = (id: string) => byId<HTMLSelectElement>(id)
export const dialog = (id: string) => byId<HTMLDialogElement>(id)

const paths: Record<string, string> = {
  sites: 'M3 4h18v16H3z M3 9h18 M8 9v11 M12 13h5 M12 16h3',
  settings: 'M3 6h6m4 0h8M3 12h11m4 0h3M3 18h3m4 0h11 M13 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M18 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M10 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  pick: 'M3 9V3h6 M15 3h6v6 M3 15v6h6 M10 10l10 4-4 2-2 4z M16 16l5 5',
  refresh: 'M21 5v6h-6 M21 11a9 9 0 1 0-2 7',
  format: 'M4 5h16M8 10h12M8 15h8M4 20h15',
  undo: 'M4 10h10a6 6 0 0 1 0 12 M9 5l-5 5 5 5',
  redo: 'M20 10H10a6 6 0 0 0 0 12 M15 5l5 5-5 5',
  find: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
  save: 'M4 3h13l4 4v14H3V3z M8 3v6h8V3 M7 21v-8h10v8',
  import: 'M12 3v12 M7 10l5 5 5-5 M3 15v5h18v-5',
  export: 'M12 15V3 M7 8l5-5 5 5 M3 15v5h18v-5',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M9 9a3 3 0 1 1 5 2l-2 2v1 M12 17v.2',
  close: 'M6 6l12 12M18 6L6 18',
  shield: 'M12 2l8 3v6q0 7-8 11-8-4-8-11V5z M9 12l2 2 5-5',
}

export function prepareUi() {
  const ns = 'http://www.w3.org/2000/svg'
  for (const host of document.querySelectorAll<HTMLElement>('[data-icon]')) {
    const svg = document.createElementNS(ns, 'svg')
    const line = document.createElementNS(ns, 'path')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('aria-hidden', 'true')
    line.setAttribute('fill', 'none')
    line.setAttribute('stroke', 'currentColor')
    line.setAttribute('stroke-width', '1.8')
    line.setAttribute('stroke-linecap', 'round')
    line.setAttribute('stroke-linejoin', 'round')
    line.setAttribute('d', paths[host.dataset.icon!])
    svg.append(line)
    host.prepend(svg)
  }
  for (const close of document.querySelectorAll<HTMLButtonElement>('[data-close]'))
    close.onclick = () => close.closest('dialog')?.close()
  button('settings').onclick = () => dialog('preferences').showModal()
  button('help').onclick = () => dialog('guide').showModal()
  byId('notice').querySelector('button')!.onclick = () => message('')
}

export function message(text: string) {
  byId('notice').hidden = !text
  byId('notice').querySelector('span')!.textContent = text
}

export function showState(origin: string, access: string, heading = '', description = '', grant = false) {
  byId('origin').textContent = origin
  byId('origin').title = origin
  byId('access').textContent = access
  byId('access').classList.toggle('ok', !heading)
  byId('heading').textContent = heading
  byId('description').textContent = description
  byId('blocked').hidden = !heading
  byId('workspace').hidden = !!heading
  byId('switch').hidden = !!heading
  byId('grant').hidden = !grant
  byId('retry').hidden = grant || access === 'Loading'
  for (const id of ['status', 'applied', 'revision']) byId(id).textContent = ''
  byId('conflict').hidden = true
}
