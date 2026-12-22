import type { Moment } from './battle'

// Short envelopes on a single audio clock. Do not schedule from future game
// ticks, so a pause, a new expedition or a fast-forward leaves no old music.
export function score() {
  let audio: AudioContext | undefined
  let master: GainNode | undefined
  let connected = false,
    enabled = true,
    lastHit = -1
  const notes = new Set<OscillatorNode>()
  // Construct the graph alongside image decoding. No source is started
  // until a gesture. Browsers that require it can retry from that gesture.
  function prepare() {
    if (audio || !enabled || !window.AudioContext) return
    try {
      const context = new AudioContext()
      const gain = context.createGain()
      gain.gain.value = 0.22
      master = gain
      audio = context
    } catch {
      // Sound is optional, including in embedded and private browsers.
    }
  }
  function unlock() {
    prepare()
    if (!enabled || !master || !audio) return
    if (!connected) {
      master.connect(audio.destination)
      connected = true
    }
    if (audio.state === 'suspended') void audio.resume().catch(() => {})
  }
  function clear() {
    for (const source of notes) source.stop()
    notes.clear()
    lastHit = -1
  }
  function mute(value: boolean) {
    enabled = !value
    if (value) clear()
    if (master) master.gain.value = value ? 0 : 0.22
  }
  function dispose() {
    clear()
    master?.disconnect()
    if (audio) void audio.close().catch(() => {})
    audio = undefined
    master = undefined
    connected = false
  }
  function tone(
    frequency: number,
    length = 0.13,
    volume = 0.25,
    delay = 0,
    end = frequency,
    shape: OscillatorType = 'sine',
  ) {
    if (!enabled || !audio || !master || notes.size >= 18) return
    const time = audio.currentTime + delay
    const node = audio.createOscillator(),
      gain = audio.createGain()
    node.type = shape
    node.frequency.setValueAtTime(frequency, time)
    node.frequency.exponentialRampToValueAtTime(end, time + length)
    gain.gain.setValueAtTime(0.001, time)
    gain.gain.exponentialRampToValueAtTime(volume, time + 0.009)
    gain.gain.exponentialRampToValueAtTime(0.0001, time + length)
    node.connect(gain).connect(master)
    notes.add(node)
    node.onended = () => {
      node.disconnect()
      gain.disconnect()
      notes.delete(node)
    }
    node.start(time)
    node.stop(time + length + 0.01)
  }
  function play(e: Moment) {
    if (!enabled || !audio) return
    if (e.kind === 'hit') {
      if (audio.currentTime - lastHit < 0.06) return
      lastHit = audio.currentTime
      if (e.role === 'mage') tone(1260, 0.2, 0.19, 0, 430, 'triangle')
      else if (e.role === 'archer') tone(680, 0.12, 0.18, 0, 240)
      else tone(e.gate ? 156 : 240, 0.17, e.gate ? 0.52 : 0.27, 0, 55, 'triangle')
    } else if (e.kind === 'arrive' && e.side === 'blue') {
      tone(392, 0.18, 0.28, 0, 520)
      tone(784, 0.26, 0.18, 0.065, 784, 'triangle')
    } else if (e.kind === 'bridge') {
      tone(e.side === 'blue' ? 880 : 370, 0.34, 0.19)
    } else if (e.kind === 'signal') {
      ;[392, 523, 659, 784].forEach((f, i) => tone(f, 0.4, 0.34, i * 0.075, f, 'triangle'))
    } else if (e.kind === 'end') {
      clear()
      tone(147, 0.44, 0.48, 0, 42, 'triangle')
      const melody = e.outcome === 'won' ? [392, 523, 659, 784, 1047] : [392, 330, 294, 220]
      melody.forEach((f, i) => tone(f, 0.68, 0.45, 0.27 + i * 0.13, f, 'triangle'))
    }
  }
  function beat(index: number) {
    const root = [196, 220, 164.81, 174.61][Math.floor(index / 8) % 4]
    const ratio = [2, 0, 3, 4, 2.5, 0, 4.5, 3][index % 8]
    if (ratio) tone(root * ratio, 0.34, 0.072)
    if (index % 2 === 0) tone(root, 0.53, 0.14, 0, root, 'triangle')
  }
  return {
    prepare,
    dispose,
    unlock,
    mute,
    clear,
    play,
    beat,
    tap: () => tone(568, 0.12, 0.2, 0, 708),
    block: () => tone(210, 0.14, 0.25, 0, 110),
  }
}
