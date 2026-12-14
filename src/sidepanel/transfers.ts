import { BACKUP_LIMIT, CSS_LIMIT } from '../shared/constants'
import type { Backup, SiteStyle } from '../shared/types'
import { assertCss } from '../shared/validation'
import { cssFilename, decodeFile, hasExternalResources, parseBackup, stringifyBackup } from '../storage/backup'

interface CurrentSite {
  origin: string
  documentId: string
  saved: string | null
  draft: string
}

type Mode = 'merge' | 'replace'
type Expected = Pick<SiteStyle, 'origin' | 'revision'>[]

interface TransferApi {
  current(): CurrentSite | null
  replaceDraft(css: string): void
  backup(): Promise<Backup>
  restore(backup: Backup, mode: Mode, expected: Expected): Promise<void>
  error(error: unknown): void
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
  const node = document.createElement(tag)
  node.textContent = text
  node.className = className
  return node
}

function choices(parent: HTMLElement, id: string, label: string, options: Record<string, string>) {
  const select = element('select')
  select.id = id
  for (const [value, name] of Object.entries(options)) select.add(new Option(name, value))
  const field = element('label', label)
  field.append(select)
  parent.append(field)
  return select
}

function preview(text: string, description: string) {
  const pre = element('pre', text)
  pre.tabIndex = 0
  pre.setAttribute('aria-label', description)
  return pre
}

function checkSite(api: TransferApi, original: CurrentSite): void {
  const current = api.current()
  if (!current || current.origin !== original.origin || current.documentId !== original.documentId ||
      current.draft !== original.draft || current.saved !== original.saved) {
    throw new Error('The active page or editor changed. Close this dialog and try again.')
  }
}

function createDialog(api: TransferApi, kind: 'import' | 'export') {
  const dialog = element('dialog')
  const heading = element('h2', kind === 'import' ? 'Import styles' : 'Export styles')
  heading.id = kind + '-heading'
  dialog.setAttribute('aria-labelledby', heading.id)
  const content = element('div')
  const error = element('p', '', 'danger')
  error.setAttribute('role', 'alert')
  const actions = element('div', '', 'actions')
  const cancel = element('button', 'Cancel')
  cancel.addEventListener('click', () => dialog.close())
  const confirm = element('button', '', 'primary')
  confirm.id = 'confirm-' + kind
  actions.append(cancel, confirm)
  dialog.append(heading, content, error, actions)
  document.body.append(dialog)
  dialog.addEventListener('close', () => dialog.remove(), { once: true })

  function showError(reason: unknown) {
    if (!dialog.open) api.error(reason)
    else error.textContent = reason instanceof Error ? reason.message : 'The transfer failed. Try again.'
  }

  let action: (() => Promise<void>) | undefined
  function setAction(label: string, apply?: () => Promise<void>) {
    error.textContent = ''
    confirm.textContent = label
    confirm.disabled = !apply
    action = apply
  }
  confirm.addEventListener('click', async () => {
    if (!action) return
    confirm.disabled = true
    const inputs = content.querySelectorAll('input, select')
    inputs.forEach(input => input.setAttribute('disabled', ''))
    try {
      await action()
      dialog.close()
    } catch (reason) {
      inputs.forEach(input => input.removeAttribute('disabled'))
      confirm.disabled = false
      showError(reason)
    }
  })

  return { dialog, content, setAction, showError }
}

function openExport(api: TransferApi) {
  const site = api.current()
  const { dialog, content, setAction } = createDialog(api, 'export')
  const options: Record<string, string> = {}
  if (site) {
    options.draft = 'Current editor · CSS'
    if (site.saved !== null) options.saved = 'Saved rule · CSS'
  }
  options.json = 'All saved rules · JSON'
  const format = choices(content, 'export-type', 'Export', options)
  const info = element('p')
  content.append(info)
  const update = () => {
    info.textContent = format.value === 'json'
      ? 'Includes settings and saved rules for all sites. Drafts are excluded.'
      : site?.origin ?? ''
  }
  format.addEventListener('change', update)
  update()

  setAction('Download', async () => {
    let file: Blob
    let name: string
    if (format.value === 'json') {
      file = new Blob([stringifyBackup(await api.backup())], { type: 'application/json' })
      name = 'custom-css-studio.json'
    } else {
      if (!site) throw new Error('No active site.')
      checkSite(api, site)
      const css = format.value === 'saved' ? site.saved : site.draft
      assertCss(css)
      file = new Blob([css], { type: 'text/css;charset=utf-8' })
      name = cssFilename(site.origin)
    }
    const link = document.createElement('a')
    link.download = name
    link.href = URL.createObjectURL(file)
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  })
  dialog.showModal()
}

function showPlan(parent: HTMLElement, incoming: Backup, local: Backup, mode: Mode) {
  const old = new Set(local.styles.map(style => style.origin))
  const additions: string[] = []
  const conflicts: string[] = []
  for (const { origin } of incoming.styles) {
    if (old.delete(origin)) conflicts.push(origin)
    else additions.push(origin)
  }
  const action = mode === 'replace' ? 'Remove' : 'Keep'
  const summary = element('p',
    'Add ' + additions.length + ' · Replace ' + conflicts.length + ' · ' + action + ' ' + old.size)
  const lines = [
    ...conflicts.map(origin => 'Replace ' + origin),
    ...additions.map(origin => 'Add ' + origin),
    ...Array.from(old, origin => action + ' ' + origin),
  ]
  const settings = incoming.settings
  const info = element('p', 'Replaces settings. Auto-save CSS will be ' +
    (settings.autoSaveCss ? 'on' : 'off') + '. All imported rules start disabled. ' +
    'Drafts and site permissions stay unchanged.')
  parent.replaceChildren(summary, info)
  if (lines.length) parent.append(preview(lines.join('\n'), 'Planned site changes'))
}

function openImport(api: TransferApi) {
  const site = api.current()
  const { dialog, content, setAction, showError } = createDialog(api, 'import')
  const options: Record<string, string> = {}
  if (site) options.css = 'Site CSS · up to 256 KiB'
  options.json = 'JSON backup · up to 4 MiB'
  const format = choices(content, 'import-type', 'Import', options)
  const file = element('input')
  file.id = 'import-file'
  file.type = 'file'
  file.setAttribute('aria-label', 'Select a UTF-8 file')
  const warning = element('p',
    'Only import trusted styles. CSS can send network requests, change forms and hide warnings.', 'warning')
  const details = element('div')
  details.setAttribute('aria-live', 'polite')
  content.append(file, warning, details)

  // A second file choice or format change invalidates pending reads and plans.
  let sequence = 0
  function reset() {
    sequence++
    details.replaceChildren()
    const css = format.value === 'css'
    setAction(css ? 'Replace draft' : 'Restore backup')
    file.accept = css ? '.css,text/css' : '.json,application/json'
  }

  async function load(selected: File, id: number) {
    const css = format.value === 'css'
    const text = await decodeFile(selected, css ? CSS_LIMIT : BACKUP_LIMIT)
    if (!dialog.open || sequence !== id) return
    if (css && site) {
      assertCss(text)
      details.replaceChildren(element('p', 'Replace the draft for ' + site.origin + '. Save separately to publish.'))
      if (hasExternalResources(text)) details.append(element('p', 'Possible external resources detected.', 'warning'))
      details.append(preview(text || '(Empty CSS)', 'CSS preview'))
      setAction('Replace draft', async () => {
        checkSite(api, site)
        await api.replaceDraft(text)
      })
      return
    }

    const backup = parseBackup(text)
    const local = await api.backup()
    if (!dialog.open || sequence !== id) return
    details.replaceChildren()
    if (backup.styles.some(style => hasExternalResources(style.css))) {
      details.append(element('p', 'Rules may load external resources.', 'warning'))
    }
    const mode = choices(details, 'restore-mode', 'Restore mode', {
      merge: 'Merge with saved rules', replace: 'Replace all saved rules',
    })
    const plan = element('div')
    details.append(plan)
    const update = () => {
      const selectedMode = mode.value === 'replace' ? 'replace' : 'merge'
      showPlan(plan, backup, local, selectedMode)
      setAction('Restore backup', () => api.restore(backup, selectedMode,
        local.styles.map(({ origin, revision }) => ({ origin, revision }))))
    }
    mode.addEventListener('change', update)
    update()
  }

  format.addEventListener('change', () => {
    file.value = ''
    reset()
  })
  file.addEventListener('change', () => {
    reset()
    const selected = file.files?.[0]
    if (!selected) return
    details.textContent = 'Reading file…'
    const id = sequence
    load(selected, id).catch(reason => {
      if (dialog.open && sequence === id) {
        details.replaceChildren()
        showError(reason)
      }
    })
  })
  reset()
  dialog.showModal()
}

export function setupTransfers(api: TransferApi): void {
  document.getElementById('import')!.addEventListener('click', () => openImport(api))
  document.getElementById('export')!.addEventListener('click', () => openExport(api))
}
