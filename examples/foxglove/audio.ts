import type { Effect } from './game'
const tones: Partial<Record<Effect['kind'], [number, number, OscillatorType, number]>> = {
  chain: [1220, 180, 'triangle', 0.12],
  block: [320, 880, 'sine', 0.24],
  ice: [1400, 790, 'sine', 0.36],
  comet: [150, 44, 'triangle', 0.36],
  shrine: [440, 1760, 'sine', 0.5],
  shot: [670, 245, 'sine', 0.09],
  spark: [280, 100, 'triangle', 0.07],
  collect: [880, 1320, 'sine', 0.13],
  dash: [880, 90, 'triangle', 0.21],
  hurt: [154, 44, 'sawtooth', 0.19],
  heal: [523, 1046, 'sine', 0.32],
  level: [659, 1318, 'sine', 0.44],
  wave: [330, 440, 'triangle', 0.36],
  nova: [197, 740, 'triangle', 0.39],
  slam: [100, 30, 'sawtooth', 0.42],
  loss: [294, 73, 'triangle', 0.85],
  victory: [523, 1568, 'sine', 0.76],
}
export function soundscape() {
  let context: AudioContext | undefined,
    enabled = true,
    last = -1
  const active = new Set<() => void>()
  function silence() {
    for (const close of active) close()
    active.clear()
  }
  function play([a, b, type, d]: NonNullable<(typeof tones)['shot']>, volume: number) {
    if (!context || !enabled) return
    const o = context.createOscillator(),
      g = context.createGain(),
      t = context.currentTime
    o.type = type
    o.frequency.setValueAtTime(a, t)
    o.frequency.exponentialRampToValueAtTime(b, t + d)
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(volume, t + 0.009)
    g.gain.exponentialRampToValueAtTime(0.0001, t + d)
    o.connect(g).connect(context.destination)
    const close = () => {
      o.stop()
      o.disconnect()
      g.disconnect()
    }
    o.onended = () => {
      o.disconnect()
      g.disconnect()
      active.delete(close)
    }
    active.add(close)
    o.start(t)
    o.stop(t + d)
  }
  // Creating the first audio device can block the main thread. Prepare it
  // alongside WebGL; the first gesture unlocks playback, never a past cue.
  function prepare() {
    if (context || !window.AudioContext) return
    try {
      context = new AudioContext()
    } catch {
      // Keep a muted game playable on devices without an audio output.
    }
  }
  return {
    prepare,
    reset(frame: number) {
      silence()
      last = frame ? Math.floor(frame / 22) : -1
    },
    dispose() {
      silence()
      void context?.close()
      context = undefined
    },
    unlock() {
      prepare()
      if (context?.state === 'suspended') void context.resume().catch(() => {})
    },
    toggle() {
      enabled = !enabled
      if (!enabled) silence()
      return enabled
    },
    update(events: Effect[], frame: number) {
      for (const kind of new Set(events.map((e) => e.kind))) {
        const tone = tones[kind]
        if (!tone) continue
        if (active.size >= 10 && (kind === 'shot' || kind === 'spark' || kind === 'collect')) continue
        if (active.size >= 14) {
          const oldest = active.values().next().value!
          active.delete(oldest)
          oldest()
        }
        play(tone, kind === 'shot' ? 0.027 : 0.062)
      }
      const beat = Math.floor(frame / 22)
      if (beat !== last && frame) {
        last = beat
        if (active.size >= 12) return
        const note = [
          0, 7, 12, 15, 14, 7, 12, 7, -4, 3, 8, 12, 15, 12, 8, 3, -2, 5, 10, 14, 17, 14, 10, 5, -5, 2, 7,
          10, 14, 12, 7, 2,
        ][beat % 32]
        const f = 146.83 * 2 ** (note / 12)
        play([f, f, 'sine', 0.62], 0.037)
        if (!(beat % 4)) play([f / 2, f / 2, 'triangle', 0.81], 0.026)
      }
    },
  }
}
