import { wrapSamples, type SoundField } from './sound-field'
import sources from '../../assets/field-audio/sources.json'

// Like the elevation worker, lazy-load a bundled resource. No network or
// filesystem permission in the renderer, even under Electron's file: origin.
const clips = import.meta.glob<string>('../../assets/field-audio/*.ogg', {
  query: '?url&inline',
  import: 'default',
})
async function recording(ctx: BaseAudioContext, key: 'water' | 'wind') {
  const name = '../../assets/field-audio/' + key + '.ogg'
  const url = await clips[name]()
  const meta = sources.find((row) => row.key === key)!
  const index = url.indexOf(';base64,')
  if (index < 0) throw Error('환경음 데이터 형식을 확인하세요.')
  const data = atob(url.slice(index + 8))
  const bytes = new Uint8Array(data.length)
  for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i)
  const track = await ctx.decodeAudioData(bytes.buffer)
  if (track.numberOfChannels !== 2 || Math.abs(track.duration - meta.seconds) > 0.05)
    throw Error('환경음 길이나 채널이 잘못되었습니다.')
  const loop = ctx.createBuffer(
    2,
    track.length - Math.round(track.sampleRate * meta.crossfade),
    track.sampleRate,
  )
  for (let i = 0; i < 2; i++) wrapSamples(track.getChannelData(i), loop.getChannelData(i))
  return loop
}

// The same graph can be scheduled in an OfflineAudioContext for a camera
// rail. Independent loop periods keep the river out of phase with the wind.
export async function makeAmbience(ctx: BaseAudioContext, wet: boolean) {
  const [windBuffer, riverBuffer] = await Promise.all([
    recording(ctx, 'wind'),
    wet ? recording(ctx, 'water') : undefined,
  ])
  const master = ctx.createGain()
  master.gain.value = 0
  master.connect(ctx.destination)
  const layer = (buffer: AudioBuffer) => {
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.loop = true
    const low = ctx.createBiquadFilter()
    low.type = 'lowpass'
    low.Q.value = -3
    const pan = ctx.createStereoPanner()
    const volume = ctx.createGain()
    source.connect(low).connect(pan).connect(volume).connect(master)
    return { source, cutoff: low.frequency, pan: pan.pan, gain: volume.gain }
  }
  const air = layer(windBuffer),
    water = riverBuffer ? layer(riverBuffer) : undefined
  function update(sample: SoundField, at = ctx.currentTime, immediate = false) {
    const target = (param: AudioParam, value: number, tau: number) => {
      if (immediate) param.setValueAtTime(value, at)
      else param.setTargetAtTime(value, at, tau)
    }
    target(air.gain, sample.wind, 0.19)
    target(air.cutoff, sample.high, 0.21)
    if (water) {
      target(water.gain, sample.water, 0.21)
      target(water.cutoff, sample.cutoff, 0.25)
      target(water.pan, sample.pan, 0.12)
    }
  }
  return {
    start(sample: SoundField, at = ctx.currentTime) {
      update(sample, at, true)
      master.gain.setValueAtTime(0, at).linearRampToValueAtTime(0.84, at + 0.6)
      air.source.start(at)
      water?.source.start(at)
    },
    update,
    fade(at = ctx.currentTime, seconds = 0.11) {
      master.gain.cancelAndHoldAtTime(at)
      master.gain.linearRampToValueAtTime(0, at + seconds)
      air.source.stop(at + seconds)
      water?.source.stop(at + seconds)
    },
  }
}

// One context per listening session. A world change drops both previous
// layers. Looking around or toggling a vegetation pass keeps the loops alive.
export class Ambience {
  private ctx = new AudioContext({ latencyHint: 'playback' })
  private graph?: Awaited<ReturnType<typeof makeAmbience>>
  private timer?: number
  private closed = false
  private visibility = () => {
    if (this.closed) return
    if (document.hidden) void this.ctx.suspend()
    else void this.ctx.resume()
  }
  async start(river: boolean, read: () => SoundField) {
    await this.ctx.resume()
    if (this.closed) return
    const graph = await makeAmbience(this.ctx, river)
    if (this.closed) return
    this.graph = graph
    graph.start(read())
    this.timer = window.setInterval(() => {
      if (!document.hidden && this.ctx.state === 'running') graph.update(read())
    }, 100)
    document.addEventListener('visibilitychange', this.visibility)
    if (document.hidden) this.visibility()
  }
  close() {
    if (this.closed) return
    this.closed = true
    window.clearInterval(this.timer)
    document.removeEventListener('visibilitychange', this.visibility)
    const close = () => void this.ctx.close()
    if (this.graph && this.ctx.state === 'running') {
      this.graph.fade()
      window.setTimeout(close, 165)
    } else close()
  }
}
