import type { Application, Command, Input, ManagedSite, Output } from '../shared/messages'
import { errorMessage } from '../shared/messages'
import { hostPattern } from '../shared/origin'
import { assertOrigin } from '../shared/validation'

interface ManagerApi {
  request<K extends Command>(type: K, payload: Input<K>): Promise<Output<K>>
  changed(origin: string, applied?: Application): void
}

function button(label: string, click: () => void, className = '') {
  const button = document.createElement('button')
  button.textContent = label
  button.className = className
  button.addEventListener('click', click)
  return button
}

function openManager(api: ManagerApi) {
  const dialog = document.createElement('dialog')
  dialog.id = 'site-manager'
  const title = document.createElement('h2')
  title.id = 'manager-title'
  title.textContent = 'Manage sites'
  dialog.setAttribute('aria-labelledby', title.id)

  const search = document.createElement('input')
  search.type = 'search'
  search.placeholder = 'Search sites'
  search.setAttribute('aria-label', search.placeholder)
  const list = document.createElement('div')
  list.id = 'site-list'
  const status = document.createElement('p')
  status.setAttribute('role', 'status')
  status.tabIndex = -1
  const actions = document.createElement('div')
  actions.className = 'actions'
  const refresh = button('Refresh', () => void run(load))
  actions.append(refresh, button('Close', () => dialog.close(), 'primary'))
  dialog.append(title, actions, search, status, list)
  document.body.append(dialog)
  dialog.addEventListener('close', () => dialog.remove(), { once: true })

  let sites: ManagedSite[] = []
  let shown = 20
  let clearConfirmation: (() => void) | undefined

  async function run(task: () => Promise<void>) {
    if (list.inert || !dialog.open) return
    list.inert = true
    refresh.disabled = search.disabled = true
    status.className = ''
    status.textContent = 'Loading…'
    try {
      await task()
    } catch (reason) {
      status.className = 'danger'
      status.textContent = errorMessage(reason) + ' Refresh to retry.'
    } finally {
      list.inert = false
      refresh.disabled = search.disabled = false
      if (dialog.open && status.textContent) status.focus()
    }
  }

  async function load() {
    sites = await api.request('LIST', {})
    for (const { origin } of sites) assertOrigin(origin)
    search.hidden = sites.length < 10 && !search.value
    status.textContent = ''
    render()
  }

  async function changed(origin: string, message: string, applied?: Application) {
    await api.changed(origin, applied)
    await load()
    status.className = applied?.failure ? 'warning' : ''
    status.textContent = message + (applied?.failure ? ' ' + applied.failure : '')
  }

  function siteRow({ origin, style, granted }: ManagedSite) {
    const row = document.createElement('section')
    row.dataset.origin = origin
    row.setAttribute('aria-label', origin)
    const heading = document.createElement('h3')
    heading.textContent = origin
    const info = document.createElement('p')
    const state = style ? (style.enabled ? 'Enabled' : 'Disabled') : 'No saved rule'
    info.textContent = state + (granted ? ' · Access granted' : ' · Open the site to grant access')
    row.append(heading, info)
    const controls = document.createElement('div')
    controls.className = 'actions'
    controls.append(button('Open', () => void run(async () => {
      await chrome.tabs.create({ url: origin })
      dialog.close()
    })))

    function confirm(kind: 'delete' | 'revoke', apply: () => Promise<void>) {
      clearConfirmation?.()
      const warning = document.createElement('p')
      warning.className = 'warning'
      warning.textContent = kind === 'delete'
        ? 'Delete the rule and draft for ' + origin + '? Site access stays unchanged.'
        : 'Revoke access to ' + hostPattern(origin) + ' on every port? Rules and drafts stay saved.'
      const original = Array.from(controls.children)
      const trigger = document.activeElement
      clearConfirmation = () => {
        warning.remove()
        controls.replaceChildren(...original)
        clearConfirmation = undefined
      }
      const cancel = button('Cancel', () => {
        clearConfirmation?.()
        if (trigger instanceof HTMLElement) trigger.focus()
      })
      const submit = button(kind === 'delete' ? 'Delete rule' : 'Revoke access',
        () => void run(apply), 'danger')
      submit.id = 'confirm-' + kind
      controls.replaceChildren(cancel, submit)
      row.insertBefore(warning, controls)
      cancel.focus()
    }

    if (style) {
      const date = document.createElement('p')
      date.textContent = new Date(style.updatedAt).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })
      row.append(date)
      const revision = style.revision
      const toggle = button(style.enabled ? 'Disable' : 'Enable', () => void run(async () => {
        const result = await api.request('TOGGLE', { origin, revision, enabled: !style.enabled })
        await changed(origin, result.style.enabled ? 'Rule enabled.' : 'Rule disabled.', result.applied)
      }))
      toggle.disabled = !granted && !style.enabled
      controls.append(toggle, button('Delete', () => confirm('delete', async () => {
        const applied = await api.request('DELETE', { origin, revision })
        await changed(origin, 'Rule and draft deleted.', applied)
      })))
    }
    if (granted) {
      controls.append(button('Revoke', () => confirm('revoke', async () => {
        await api.request('REVOKE', { origin })
        await changed(origin, 'Access revoked for all ports on this host and protocol.')
      })))
    }
    row.append(controls)
    return row
  }

  function render() {
    clearConfirmation = undefined
    const query = search.value.toLowerCase().trim()
    const matches = sites.filter(site => site.origin.toLowerCase().includes(query))
    list.replaceChildren(...matches.slice(0, shown).map(siteRow))
    if (matches.length > shown) list.append(button('Show more', () => {
      shown += 20
      render()
    }))
    if (matches.length === 0) list.textContent = query ? 'No matching sites.' : 'No saved rules or site access yet.'
  }

  search.addEventListener('input', () => {
    shown = 20
    render()
  })
  dialog.showModal()
  void run(load)
}

export function setupManager(api: ManagerApi): void {
  document.getElementById('manage')!.addEventListener('click', () => openManager(api))
}
