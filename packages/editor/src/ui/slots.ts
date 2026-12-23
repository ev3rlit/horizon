// A host identifies the tool. Its parent is an interchangeable layout slot.
// Only connected slots need React content, even inside nested canvases.
export class Slots {
  // Reparenting an iframe via remove()/append() destroys its browsing context.
  // Keep hosts connected across a layout commit, including group/ungroup.
  constructor(private parking?: { current: HTMLElement | null }) {}
  readonly hosts = new Map<string, HTMLElement>()
  private active = new Set<string>()
  private listeners = new Set<() => void>()
  private version = 0
  snapshot = () => this.version
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  private update() {
    this.version++
    this.listeners.forEach((fn) => fn())
  }
  placed(id: string) {
    return this.active.has(id)
  }
  mount(id: string, slot: HTMLElement) {
    const host = this.hosts.get(id) ?? document.createElement('div')
    host.className = 'tool-host'
    this.hosts.set(id, host)
    if (host.isConnected && slot.isConnected && slot.moveBefore) slot.moveBefore(host, null)
    else slot.append(host)
    this.active.add(id)
    this.update()
    return () => {
      if (host.parentElement !== slot) return
      const parking = this.parking?.current
      if (parking?.isConnected && host.isConnected && parking.moveBefore) {
        parking.moveBefore(host, null)
        queueMicrotask(() => {
          if (host.parentElement === parking) host.remove()
        })
      } else host.remove()
      this.active.delete(id)
      this.update()
    }
  }
}
