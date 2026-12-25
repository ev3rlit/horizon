import {
  audioGraph,
  bus,
  compileAudioGraph,
  connectAudio,
  control,
  gain,
  looping,
  lowpass,
  mix,
  pan,
  replaceBus,
  speaker,
} from '../../../packages/engine/src/audio'
import { milliseconds, seconds } from '../../../packages/engine/src/chrono/units'
import { normalized, range } from '../../../packages/engine/src/units'
import {
  asIssue,
  causedBy,
  EngineFault,
  issue,
  type EngineIssue,
  type Result,
} from '../../../packages/engine/src/result'
import { wrapSamples, type SoundField } from './sound-field'
import sources from '../assets/field-audio/sources.json'

// Like the elevation worker, lazy-load a bundled resource. No network or
// filesystem permission in the renderer, even under Electron's file: origin.
const clips = import.meta.glob<string>('../assets/field-audio/*.ogg', {
  query: '?url&inline',
  import: 'default',
})
async function recording(ctx: BaseAudioContext, key: string) {
  if (key !== 'wind' && key !== 'water')
    throw new EngineFault(issue('audio.asset', { phase: 'effect', context: { asset: key } }))
  const name = '../assets/field-audio/' + key + '.ogg'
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

const air = bus(
  'air',
  looping('wind'),
  lowpass(control('high', range('Hz', 100, 11300), milliseconds(210)), -3),
  pan(0),
  gain(control('wind', normalized(), milliseconds(190))),
)
const river = bus(
  'river',
  looping('water'),
  lowpass(control('cutoff', range('Hz', 100, 9500), milliseconds(250)), -3),
  pan(control('pan', range('ratio', -1, 1), milliseconds(120))),
  gain(control('water', normalized(), milliseconds(210))),
)
const master = (...inputs: string[]) =>
  speaker('main', mix(inputs), 0.84, milliseconds(600), milliseconds(110))
export const meadow = audioGraph('Meadow', air, master('air'))
export const valley = audioGraph('Valley', meadow, river, replaceBus(master('air', 'river')))

function value<T>(result: Result<T>) {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}

// Separate loading from attachment: a cancelled decode must never acquire
// nodes on a context which was already released by another world.
async function prepare(ctx: BaseAudioContext, wet: boolean) {
  const plan = compileAudioGraph(wet ? valley : meadow)
  const recordings = await Promise.all(
    plan.assets.map(async (key) => {
      try {
        return [key, await recording(ctx, key)] as const
      } catch (error) {
        throw new EngineFault(
          causedBy(
            issue('ambience.recording', {
              phase: 'effect',
              context: { asset: key },
            }),
            asIssue(error, 'effect', 'audio.decode'),
          ),
        )
      }
    }),
  )
  return () => {
    const playback = value(connectAudio(plan, ctx, Object.fromEntries(recordings)))
    const levels = (sample: SoundField) => (wet ? sample : { wind: sample.wind, high: sample.high })
    return {
      get playing() {
        return playback.state === 'playing'
      },
      start: (sample: SoundField, at?: number) => value(playback.start(levels(sample), at)),
      update: (sample: SoundField, at?: number, immediate = false) =>
        value(playback.update(levels(sample), at, immediate)),
      fade: (at?: number, tail?: number) =>
        value(playback.fade(at, tail === undefined ? undefined : seconds(tail))),
      releaseMs: plan.output.release * 1000,
      close: () => value(playback.close()),
    }
  }
}

// Preserve the camera-rail interface for offline rendering.
export async function makeAmbience(ctx: BaseAudioContext, wet: boolean) {
  return (await prepare(ctx, wet))()
}

export class Ambience {
  private ctx = new AudioContext({ latencyHint: 'playback' })
  private graph?: Awaited<ReturnType<typeof makeAmbience>>
  private timer?: number
  private closed = false
  constructor(private readonly report: (error: EngineIssue) => void) {}
  private fail = (error: unknown) => {
    if (this.closed) return
    this.close()
    this.report(asIssue(error, 'effect', 'ambience.session'))
  }
  private visibility = () => {
    if (this.closed) return
    void (document.hidden ? this.ctx.suspend() : this.ctx.resume()).catch(this.fail)
  }
  async start(river: boolean, read: () => SoundField) {
    try {
      await this.ctx.resume()
      if (this.closed) return
      const attach = await prepare(this.ctx, river)
      if (this.closed) return
      const graph = (this.graph = attach())
      graph.start(read())
      this.timer = window.setInterval(() => {
        if (this.closed || document.hidden || this.ctx.state !== 'running') return
        try {
          graph.update(read())
        } catch (error) {
          this.fail(error)
        }
      }, 100)
      document.addEventListener('visibilitychange', this.visibility)
      if (document.hidden) this.visibility()
    } catch (error) {
      this.fail(error)
    }
  }
  close() {
    if (this.closed) return
    this.closed = true
    window.clearInterval(this.timer)
    document.removeEventListener('visibilitychange', this.visibility)
    const graph = this.graph
    this.graph = undefined
    const cleanup = (error: unknown) => this.report(asIssue(error, 'effect', 'ambience.cleanup'))
    const close = () => {
      try {
        graph?.close()
      } catch (error) {
        cleanup(error)
      }
      void this.ctx.close().catch(cleanup)
    }
    if (graph?.playing && this.ctx.state === 'running') {
      try {
        graph.fade()
        window.setTimeout(close, graph.releaseMs + 55)
      } catch (error) {
        close()
        cleanup(error)
      }
    } else close()
  }
}
