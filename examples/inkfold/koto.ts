import type { Beat } from './tale'
export function koto() {
  let ac: AudioContext | undefined
  try {
    ac = new AudioContext()
  } catch {
    /* The visual marks carry every decision. */
  }
  let enabled = true
  const notes = new Set<AudioScheduledSourceNode>()
  const hush = () => {
    for (const note of notes) {
      note.stop()
      note.disconnect()
    }
    notes.clear()
  }
  function voice(
    node: AudioScheduledSourceNode,
    start: number,
    length: number,
    amp: number,
    cutoff?: number,
  ) {
    if (!ac || !enabled || notes.size >= 24) return
    const envelope = ac.createGain()
    let sender: AudioNode = node
    if (cutoff) {
      const filter = ac.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.setValueAtTime(cutoff, start)
      filter.frequency.exponentialRampToValueAtTime(510, start + length)
      filter.Q.value = 0.8
      sender = node.connect(filter)
    }
    envelope.gain.setValueAtTime(0.00001, start)
    envelope.gain.linearRampToValueAtTime(amp, start + 0.007)
    envelope.gain.exponentialRampToValueAtTime(0.00001, start + length)
    sender.connect(envelope).connect(ac.destination)
    node.onended = () => {
      notes.delete(node)
      node.disconnect()
      sender.disconnect()
      envelope.disconnect()
    }
    notes.add(node)
    node.start(start)
    node.stop(start + length + 0.015)
  }
  function string(f: number, wait = 0, energy = 0.12, duration = 1.33) {
    if (!ac || !enabled) return
    const at = ac.currentTime + wait
    for (const partial of [1, 2.004, 3.03, 5.07]) {
      const node = ac.createOscillator()
      node.type = 'sine'
      node.frequency.setValueAtTime(f * partial * 1.019, at)
      node.frequency.exponentialRampToValueAtTime(f * partial, at + 0.029)
      voice(node, at, duration / partial, energy / partial)
    }
  }
  let noise: AudioBuffer | undefined
  function crease() {
    if (!ac || !enabled) return
    if (!noise) {
      noise = ac.createBuffer(1, Math.ceil(0.4 * ac.sampleRate), ac.sampleRate)
      const data = noise.getChannelData(0)
      let s = 173
      for (let i = 0; i < data.length; i++) {
        s = (Math.imul(s, 1103515245) + 12345) | 0
        data[i] = (s / 2147483648) * (0.61 + 0.3 * Math.sin(i * 0.003) + 0.08 * Math.sin(i * 0.02))
      }
    }
    for (const delay of [0, 0.076]) {
      const source = ac.createBufferSource()
      source.buffer = noise
      voice(source, ac.currentTime + delay, 0.295, 0.29, delay ? 3410 : 2080)
    }
    string(293.66, 0, 0.075, 0.65)
    string(440, 0.092, 0.075, 0.59)
  }
  function strike() {
    if (!ac || !enabled) return
    const drum = ac.createOscillator()
    drum.type = 'triangle'
    drum.frequency.setValueAtTime(136, ac.currentTime)
    drum.frequency.exponentialRampToValueAtTime(41, ac.currentTime + 0.24)
    voice(drum, ac.currentTime, 0.38, 0.19)
    string(827, 0, 0.06, 0.2)
    string(589, 0.045, 0.08, 0.32)
  }
  let chord = 0,
    next = Infinity
  function action(b: Beat) {
    if (!ac || !enabled) return
    next = ac.currentTime + 2.7
    if (b.kind === 'skip') return
    const fell = b.hits.some((h) => h.fallen)
    switch (b.kind) {
      case 'fold':
        hush()
        crease()
        break
      case 'step':
        string(349.23, 0, 0.071, 0.58)
        break
      case 'cut':
        string(783.99, 0, 0.094, 0.34)
        string(196, 0.02, 0.1, 0.4)
        break
      case 'rest':
        string(146.83, 0, 0.1, 0.67)
        string(220, 0.11, 0.11, 0.64)
        break
      case 'echo':
        string(587.33)
        string(880, 0.088, 0.065)
        break
      case 'well':
        string(659.25)
        string(987.77, 0.11, 0.062)
        break
      case 'fog':
        string(65.41)
        string(69.29, 0.06, 0.066)
        break
      case 'thorn':
        string(246.94, 0, 0.08, 0.2)
        break
      case 'strike':
        if (!b.hits.length) string(130.81, 0, 0.052, 0.34)
        else strike()
    }
    if (fell) string(1046.5, 0.071, 0.045, 0.51)
  }
  function cadence(name: 'cleared' | 'dead' | 'won' | 'path') {
    hush()
    const tune = {
      cleared: [293.66, 440, 587.33],
      dead: [293.66, 246.94, 196, 130.81],
      won: [293.66, 392, 440, 587.33, 880, 1174.6],
      path: [220, 440],
    }
    for (const [j, hz] of tune[name].entries()) string(hz, 0.136 * j, 0.088, 1.72)
    next = ac ? ac.currentTime + 4 : Infinity
  }
  function song() {
    if (!ac || !enabled || ac.currentTime < next || ac.state !== 'running') return
    next = ac.currentTime + 2.92
    const root = [146.83, 196, 110, 130.81][chord % 4]
    string(root, 0, 0.032, 3.3)
    string(root * 3, 0.35, 0.023, 2)
    if (chord % 2) string(root * 4, 0.79, 0.018, 1.77)
    chord++
  }
  return {
    action,
    cadence,
    song,
    reset() {
      next = Infinity
      chord = 0
      hush()
    },
    unlock() {
      if (ac?.state === 'suspended') void ac.resume().catch(() => {})
    },
    toggle() {
      enabled = !enabled
      if (!enabled) hush()
      else string(587)
      return enabled
    },
    dispose() {
      hush()
      void ac?.close()
    },
  }
}
