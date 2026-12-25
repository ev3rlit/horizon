import type { Presentation, Route } from '../../engine/src/domains'
import { asIssue, issue, type EngineIssue } from '../../engine/src/result'

/** Device resources belong to a single mounted scene. Creating the host does
 * not create an AudioContext. A live command, never a cursor seek, starts it. */
export function presentationHost(report: (error: EngineIssue) => void, visuals = true) {
  let context: AudioContext | undefined
  const flashes = new Set<HTMLElement>()
  let disposed = false
  function failed(error: unknown, route: Route) {
    report(
      issue('presentation.' + route.kind, {
        phase: 'effect',
        context: { committed: true, output: route.output },
        cause: asIssue(error, 'effect', 'device.unavailable'),
      }),
    )
  }
  function sound(route: Extract<Route, { kind: 'tone' }>) {
    const audio = (context ??= new AudioContext())
    if (audio.state === 'suspended')
      void audio.resume().catch((error) => {
        if (!disposed) failed(error, route)
      })
    const oscillator = audio.createOscillator(),
      envelope = audio.createGain()
    const now = audio.currentTime,
      end = now + route.duration
    oscillator.frequency.value = route.frequency
    envelope.gain.setValueAtTime(0, now)
    envelope.gain.linearRampToValueAtTime(route.gain, now + Math.min(0.008, route.duration / 4))
    envelope.gain.exponentialRampToValueAtTime(0.00001, end)
    oscillator.connect(envelope).connect(audio.destination)
    oscillator.onended = () => {
      oscillator.disconnect()
      envelope.disconnect()
    }
    oscillator.start(now)
    oscillator.stop(end)
  }
  function flash(route: Extract<Route, { kind: 'flash' }>) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const mark = document.createElement('div')
    mark.className = 'game-flash'
    mark.setAttribute('aria-hidden', 'true')
    mark.style.cssText =
      'position:fixed;inset:0;z-index:1;pointer-events:none;background:radial-gradient(ellipse at center, transparent 40%, ' +
      route.color +
      '73)'
    const effect = mark.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: route.duration * 1000,
      easing: 'ease-out',
    })
    effect.onfinish = effect.oncancel = () => {
      flashes.delete(mark)
      mark.remove()
    }
    flashes.add(mark)
    document.body.append(mark)
  }
  return {
    present(items: readonly Presentation[]) {
      if (disposed) return
      for (const { route } of items) {
        try {
          if (route.kind === 'tone') sound(route)
          else if (visuals) flash(route)
        } catch (error) {
          failed(error, route)
        }
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      for (const flash of flashes) {
        flash.getAnimations().forEach((animation) => animation.cancel())
        flash.remove()
      }
      flashes.clear()
      if (context) void context.close().catch((error) => report(asIssue(error, 'effect', 'audio.close')))
    },
  }
}
