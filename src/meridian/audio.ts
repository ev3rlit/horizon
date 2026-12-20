export function listeningPoint(
  x: number,
  z: number,
  sn: number,
  cs: number,
  sources: readonly number[][],
) {
  let near = Infinity,
    pan = 0
  for (const [a, b, k] of sources) {
    const d = Math.hypot(a - x, b - z)
    if (d / k < near) {
      near = d / k
      pan = ((a - x) * cs - (b - z) * sn) / Math.max(0.01, d)
    }
  }
  return { near, pan }
}
export class Soundscape {
  ctx: BaseAudioContext
  master: GainNode
  wind: BiquadFilterNode
  body: GainNode
  pan: StereoPannerNode
  buffer: AudioBuffer
  echo: DelayNode
  tail: GainNode
  sift: GainNode
  dustPan: StereoPannerNode
  lowpass: BiquadFilterNode
  nextBell = 4
  constructor(c: BaseAudioContext = new AudioContext()) {
    this.ctx = c
    this.master = c.createGain()
    this.wind = c.createBiquadFilter()
    this.body = c.createGain()
    this.pan = c.createStereoPanner()
    this.buffer = c.createBuffer(1, c.sampleRate * 7, c.sampleRate)
    this.echo = c.createDelay()
    this.tail = c.createGain()
    this.sift = c.createGain()
    this.dustPan = c.createStereoPanner()
    this.lowpass = c.createBiquadFilter()
    this.master.gain.value = 0.48
    this.master.connect(c.destination)
    const data = this.buffer.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    const air = c.createBufferSource()
    air.buffer = this.buffer
    air.loop = true
    air.connect(this.wind).connect(this.master)
    air.start()
    this.echo.delayTime.value = 0.32
    this.echo.connect(this.tail).connect(this.master)
    this.tail.connect(this.echo)
    const hiss = c.createBufferSource(),
      sand = c.createBiquadFilter()
    hiss.buffer = this.buffer
    hiss.loop = true
    hiss.playbackRate.value = 0.73
    sand.type = 'bandpass'
    sand.frequency.value = 1830
    sand.Q.value = 2
    this.sift.gain.value = 0
    hiss.connect(sand).connect(this.sift).connect(this.dustPan).connect(this.master)
    hiss.start(0, 2)
    this.body.connect(this.lowpass).connect(this.pan).connect(this.master)
    this.body.connect(this.echo)
    for (const freq of [38, 38.12, 57.05, 76.17, 114.2, 171.4]) {
      const o = c.createOscillator(),
        g = c.createGain()
      o.frequency.value = freq
      g.gain.value = 3.8 / freq
      o.connect(g).connect(this.body)
      o.start()
    }
  }
  update(t: number, d: number, side: number, now = this.ctx.currentTime) {
    const near = Math.exp(-d / 120)
    this.wind.frequency.setTargetAtTime(
      370 + 145 * Math.sin(t * 0.28) + 96 * Math.sin(t * 0.67) - 128 * near,
      now,
      0.15,
    )
    this.body.gain.setTargetAtTime((0.084 + near) * (0.71 + 0.25 * Math.cos(t * 0.33)), now, 0.24)
    this.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, side)), now, 0.12)
    this.sift.gain.setTargetAtTime(
      0.047 * Math.pow(0.5 + 0.5 * Math.sin(t * 0.54 + Math.sin(t * 0.26)), 3),
      now,
      0.09,
    )
    this.dustPan.pan.setTargetAtTime(Math.sin(t * 0.54), now, 0.1)
    this.lowpass.frequency.setTargetAtTime(76 + near * 560, now, 0.25)
    if (t > this.nextBell) {
      this.nextBell = t + 19 + Math.random() * 28
      for (const hz of [86.3, 127.8, 216, 349.1]) {
        const source = this.ctx.createOscillator(),
          gain = this.ctx.createGain()
        source.frequency.setValueAtTime(hz, now)
        source.frequency.linearRampToValueAtTime(hz * 0.965, now + 10)
        gain.gain.setValueAtTime(0.00001, now)
        gain.gain.exponentialRampToValueAtTime(3 / hz, now + 1.1)
        gain.gain.exponentialRampToValueAtTime(0.00001, now + 12)
        source.connect(gain).connect(this.body)
        source.start(now)
        source.stop(now + 12)
      }
    }
    this.tail.gain.setTargetAtTime(0.08 + 0.51 * near, now, 0.3)
  }
  step(metal: boolean, tone: number) {
    const c = this.ctx,
      t = c.currentTime,
      g = c.createGain(),
      b = c.createBufferSource(),
      f = c.createBiquadFilter()
    b.buffer = this.buffer
    f.type = 'bandpass'
    f.frequency.value = tone
    g.gain.setValueAtTime(0.31, t)
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.24)
    b.connect(f).connect(g).connect(this.master)
    g.connect(this.echo)
    b.start(t, Math.random() * 5, 0.3)
    const o = c.createOscillator()
    o.frequency.value = metal ? 228 : 87
    o.frequency.exponentialRampToValueAtTime(metal ? 210 : 40, t + 0.09)
    o.connect(g)
    o.start()
    o.stop(t + 0.25)
  }
}
