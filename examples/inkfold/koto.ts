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
  return {
    crease,
    strike,
    hush,
    string,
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
