import { pickerOverlays } from './dom-context'
import { selectorFor, type Selection } from './selector'

export type PickResult = { sessionId: string; error?: string } & Partial<Selection>

export class Picker {
  private active?: { sessionId: string; dispose: () => void }
  private selected?: WeakRef<Element>

  constructor(
    private readonly report: (result: PickResult) => void,
    private readonly trustedClick = (event: MouseEvent) => event.isTrusted,
  ) {}

  get lastSelected() {
    return this.selected?.deref()
  }

  cancel(sessionId?: string) {
    if (!sessionId) this.selected = undefined
    if (this.active && (!sessionId || this.active.sessionId === sessionId)) {
      this.active.dispose()
      this.active = undefined
    }
  }

  start(sessionId: string) {
    if (this.active) throw new Error('Element picker already active.')
    if (!document.documentElement) throw new Error('Wait for the page to load before picking.')
    const controller = new AbortController()
    const { signal } = controller
    const capture = { capture: true, signal }
    const overlay = document.createElement('div')
    pickerOverlays.add(overlay)
    overlay.setAttribute('aria-hidden', 'true')
    overlay.style.cssText = [
      'all: initial', 'position: fixed', 'pointer-events: none', 'display: none',
      'z-index: 2147483647', 'box-sizing: border-box', 'background: rgba(32, 125, 255, .15)',
      'outline: 2px solid #207dff', 'outline-offset: -1px',
    ].join(' !important;') + ' !important;'
    document.documentElement.appendChild(overlay)
    let target: Element | undefined
    let frame = 0

    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        if (!target?.isConnected) {
          overlay.style.setProperty('display', 'none', 'important')
          return
        }
        const { top, left, width, height } = Element.prototype.getBoundingClientRect.call(target)
        for (const [key, value] of Object.entries({ top, left, width, height })) {
          overlay.style.setProperty(key, value + 'px', 'important')
        }
        overlay.style.setProperty('display', 'block', 'important')
      })
    }
    const suppress = (event: Event) => {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    const stop = (error?: string) => {
      this.cancel(sessionId)
      this.report(error ? { sessionId, error } : { sessionId })
    }
    const timeout = window.setTimeout(() => stop('Element picker timed out.'), 60_000)
    this.active = {
      sessionId,
      dispose: () => {
        controller.abort()
        window.clearTimeout(timeout)
        if (frame) cancelAnimationFrame(frame)
        overlay.remove()
      },
    }

    window.addEventListener('pointermove', event => {
      if (event.target instanceof Element && event.target !== overlay) {
        target = event.target
        schedule()
      }
    }, capture)
    window.addEventListener('scroll', schedule, capture)
    window.addEventListener('resize', schedule, capture)
    window.addEventListener('pagehide', () => this.cancel(), capture)
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stop()
    }, capture)
    window.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        suppress(event)
        stop()
      }
    }, capture)
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'auxclick', 'contextmenu']) {
      window.addEventListener(type, suppress, capture)
    }
    window.addEventListener('click', event => {
      if (!this.trustedClick(event)) return
      suppress(event)
      this.cancel(sessionId)
      const element = event.target
      try {
        if (!(element instanceof Element) || element === overlay) throw new Error()
        const selection = selectorFor(element)
        this.selected = new WeakRef(element)
        this.report({ sessionId, ...selection })
      } catch {
        this.report({ sessionId, error: 'Could not identify this element. Try another one.' })
      }
    }, capture)
  }
}
