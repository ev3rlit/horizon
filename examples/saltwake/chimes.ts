import type { Pulse } from './harbor'
export function chimes() {
  let context: AudioContext | undefined
  try {
    context = new AudioContext()
  } catch {
    /* Silent mode remains playable. */
  }
  let enabled = true
  const voices = new Set<OscillatorNode>()
  function hush() {
    for (const v of voices) {
      v.stop()
      v.disconnect()
    }
    voices.clear()
  }
  function tone(
    f: number,
    amplitude: number,
    seconds: number,
    delay = 0,
    end = f,
    type: OscillatorType = 'sine',
  ) {
    if (!context || !enabled || voices.size >= 32) return
    const t = context.currentTime + delay,
      osc = context.createOscillator(),
      env = context.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(f, t)
    osc.frequency.exponentialRampToValueAtTime(end, t + seconds)
    env.gain.setValueAtTime(0.00001, t)
    env.gain.linearRampToValueAtTime(amplitude, t + 0.008)
    env.gain.exponentialRampToValueAtTime(0.00001, t + seconds)
    osc.connect(env).connect(context.destination)
    osc.onended = () => {
      voices.delete(osc)
      osc.disconnect()
      env.disconnect()
    }
    voices.add(osc)
    osc.start(t)
    osc.stop(t + seconds + 0.01)
  }
  function play(e: Pulse) {
    if (e.kind === 'ring') {
      hush()
      const base = e.lane === 'north' ? 293.66 : 220
      for (const n of [1, 2.003, 2.75, 4.08, 6.13]) {
        tone(base * n, 0.14 / n, 3.8 / Math.sqrt(n))
        tone(base * n * 0.993, 0.065 / n, 3.5 / Math.sqrt(n), 0.17)
      }
      tone(96, 0.16, 0.83, 0, 30, 'triangle')
      tone(174, 0.05, 0.72, 0.12, 630)
    } else {
      tone(124, 0.11, 0.65, 0, 36, 'triangle')
      tone(77, 0.1, 1.15, 0.06, 41)
    }
  }
  return {
    play,
    hush,
    unlock() {
      if (context?.state === 'suspended') void context.resume().catch(() => {})
    },
    toggle() {
      enabled = !enabled
      if (!enabled) hush()
      else tone(440, 0.07, 0.4)
      return enabled
    },
    dispose() {
      hush()
      void context?.close()
    },
  }
}
