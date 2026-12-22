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
  let next = 0,
    bar = 0,
    quiet = 0
  const last = new Map<string, number>()
  function music(danger: boolean) {
    if (!enabled || !context || context.state !== 'running' || context.currentTime < next) return
    const now = context.currentTime
    const chord = [146.83, 110, 130.81, 98][(bar >> 3) % 4]
    next = now + (danger ? 0.295 : 0.42)
    if (now >= quiet && voices.size < 12) {
      const n = [12, 19, 22, 19, 17, 19, 15, 10, 12, 24, 22, 19, 17, 10, 12, 7][bar % 16]
      const f = chord * 2 ** (n / 12)
      tone(f, 0.031, 1.2, 0, f * 0.997)
      tone(2.002 * f, 0.009, 0.47)
      if (bar % 4 === 0) {
        tone(chord * 0.5, 0.052, 2.15)
        tone(chord, 0.017, 2.15)
      }
      if (danger && bar % 2 === 0) tone(132, 0.056, 0.29, 0, 43, 'triangle')
    }
    bar++
  }
  function play(e: Pulse) {
    if (!enabled || !context) return
    const now = context.currentTime
    if (now - (last.get(e.kind) ?? -1) < 0.076) return
    last.set(e.kind, now)
    if (['ring', 'victory', 'loss', 'alarm'].includes(e.kind)) quiet = now + 1.26
    if (['bolt', 'fire', 'sink'].includes(e.kind) && (now < quiet || voices.size >= 14)) return
    if (e.kind === 'ring') {
      hush()
      const base = e.lane === 'north' ? 293.66 : 220
      for (const n of [1, 2.003, 2.75, 4.08, 6.13]) {
        tone(base * n, 0.14 / n, 3.8 / Math.sqrt(n))
        tone(base * n * 0.993, 0.065 / n, 3.5 / Math.sqrt(n), 0.17)
      }
      tone(96, 0.16, 0.83, 0, 30, 'triangle')
      tone(174, 0.05, 0.72, 0.12, 630)
    } else if (e.kind === 'bolt') {
      tone(1210, 0.035, 0.11, 0, 256, 'triangle')
      tone(460, 0.025, 0.08, 0.036, 175)
    } else if (e.kind === 'fire') {
      tone(180, 0.077, 0.34, 0, 45, 'triangle')
      tone(75, 0.042, 0.58, 0.06, 31)
    } else if (e.kind === 'sink' || e.kind === 'sell') {
      tone(782, 0.043, 0.19, 0, 1046)
      tone(1318, 0.019, 0.27, 0.07)
    } else if (e.kind === 'build' || e.kind === 'upgrade') {
      tone(196, 0.08, 0.29, 0, 59, 'triangle')
      for (const [i, n] of (e.kind === 'build' ? [392, 587] : [392, 587, 784]).entries())
        tone(n, 0.068, 0.48, 0.05 + i * 0.09)
    } else if (
      e.kind === 'victory' ||
      e.kind === 'loss' ||
      e.kind === 'harvest' ||
      e.kind === 'launch'
    ) {
      hush()
      const notes = {
        victory: [293, 440, 587, 739, 880, 1174],
        loss: [330, 311, 220, 147, 110],
        harvest: [440, 554, 659],
        launch: [220, 293, 440],
      }
      for (const [i, f] of notes[e.kind].entries()) {
        tone(f, 0.087, 1.4, i * 0.14)
        tone(f * 0.5, 0.042, 1.7, i * 0.14)
      }
    } else if (e.kind === 'alarm' || e.kind === 'brace' || e.kind === 'crown') {
      tone(247, 0.093, 0.42, 0, 196, 'triangle')
      tone(247, 0.089, 0.51, 0.16, 130, 'triangle')
      if (e.kind === 'alarm') tone(73, 0.1, 2.6, 0.2, 54)
    } else {
      tone(124, 0.11, 0.65, 0, 36, 'triangle')
      tone(77, 0.1, 1.15, 0.06, 41)
    }
  }
  return {
    play,
    music,
    reset() {
      hush()
      last.clear()
      bar = 0
      next = quiet = 0
    },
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
