import { attempt, EngineFault } from '../../../../src/engine/result'
import { capture, exchange, receive, type Exchange } from '../model/share'
import type { Editor } from '../model/editor'
import type { Permissions } from '../model/commands'
import { reject } from '../model/edit'

// Local-only, opt-in channel. Receiving never executes commands. Only validated
// packages reach the inbox, and acceptance still goes through editor.review.
export class Room {
  private channel?: BroadcastChannel
  readonly inbox: Exchange[] = []
  private origin: ReturnType<typeof capture>
  sent = 0
  constructor(private editor: Editor) {
    this.origin = capture(editor)
  }
  get connected() {
    return !!this.channel
  }
  connect() {
    if (this.channel) return
    const channel = new BroadcastChannel('everlight.editor.v1/' + this.origin.document)
    channel.onmessage = ({ data }) => {
      if (channel !== this.channel) return
      const result = this.accept(data)
      if (!result.ok) this.editor.report(new EngineFault(result.error))
    }
    this.channel = channel
    this.editor.notify()
  }
  accept(input: unknown) {
    return attempt(
      () => {
        if (this.inbox.length >= 8)
          reject('exchange.limit', ['inbox'], '받은 변경을 먼저 검토하거나 지우세요.')
        const item = receive(input)
        if (!item.ok) throw new EngineFault(item.error)
        if (item.value.document !== this.origin.document)
          reject('document.mismatch', ['document'], '같은 프로젝트의 제안만 받을 수 있습니다.')
        this.inbox.push(item.value)
        this.editor.notify()
      },
      'validation',
      'exchange.invalid',
    )
  }
  discard(item: Exchange) {
    const at = this.inbox.indexOf(item)
    if (at !== -1) this.inbox.splice(at, 1)
    this.editor.notify()
  }
  mark() {
    this.origin = capture(this.editor)
    this.editor.notify()
  }
  create(selected: Permissions) {
    return exchange(this.origin, this.editor, selected)
  }
  send(selected: Permissions) {
    if (!this.channel) reject('exchange.disconnected', ['channel'], '먼저 이 탭을 연결하세요.')
    this.channel.postMessage(this.create(selected))
    this.sent++
    this.editor.notify()
  }
  close() {
    if (this.channel) this.channel.onmessage = null
    this.channel?.close()
    this.channel = undefined
    this.editor.notify()
  }
  metrics() {
    return { connected: this.connected, received: this.inbox.length, sent: this.sent }
  }
}
