import { identifier, record, type Command, type Input, type Notice, type Output } from '../shared/messages'

export class RemoteError extends Error {
  constructor(public readonly code: string, message: string) { super(message) }
}

export function connect(notify: (notice: Notice) => void, lost: () => void) {
  const port = chrome.runtime.connect({ name: 'studio.v1' })
  const pending = new Map<string, { resolve(value: unknown): void; reject(e: Error): void }>()
  let connected = true
  port.onMessage.addListener((reply: unknown) => {
    if (!record(reply)) return
    if (reply.event === 'CHANGED' || reply.event === 'REFRESH' || reply.event === 'PICK_RESULT') {
      notify(reply as Notice)
      return
    }
    if (!identifier(reply.requestId)) return
    const job = pending.get(reply.requestId)
    if (!job) return
    pending.delete(reply.requestId)
    if (reply.ok === true) job.resolve(reply.data)
    else if (record(reply.error) && typeof reply.error.code === 'string' && typeof reply.error.message === 'string')
      job.reject(new RemoteError(reply.error.code, reply.error.message))
    else job.reject(new Error('Invalid response from the extension.'))
  })
  port.onDisconnect.addListener(() => {
    connected = false
    const error = new Error(chrome.runtime.lastError?.message || 'Reconnecting to the extension…')
    for (const job of pending.values()) job.reject(error)
    pending.clear()
    lost()
  })
  function request<K extends Command>(type: K, payload: Input<K>): Promise<Output<K>> {
    return new Promise((resolve, reject) => {
      if (!connected) throw new Error('Reconnecting to the extension…')
      const requestId = crypto.randomUUID()
      pending.set(requestId, { resolve: value => resolve(value as Output<K>), reject })
      try { port.postMessage({ v: 1, type, requestId, payload }) }
      catch (error) { pending.delete(requestId); reject(error) }
    })
  }
  return request
}
