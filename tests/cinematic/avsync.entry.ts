/** Browser probes measure the mixed samples and decoded pixels. Only explicit
 * calibration mode sends those pulses to the output and paints a sensor patch. */
import {
  listener,
  performanceAt,
  transition,
  type Cue,
} from '../../packages/engine/src/cinematic/director.js'
import { fail, ok, type Result } from '../../packages/engine/src/cinematic/result.js'
import cases from '../../docs/features/cinematic-engine/fixtures/02/cases.json' with { type: 'json' }

const fixture = cases.cases['P4-B']
const rate = 48000
// The interval starts a second before game tick 6481. A 60 Hz event stays at
// its true sample rather than snapping to the beginning of film frame 2592.
const origin = (6481 - 60) * 800
const cue: Cue = {
  id: fixture.cue,
  span: [origin + 24000, origin + 72000],
  text: 'Go',
  speaker: 'actor',
  lookAt: 'guest',
  prop: 'switch',
  mouth: [
    [origin + 24000, 0],
    [origin + 26000, 1],
    [origin + 30000, 0],
  ],
}
const width = 256,
  height = 64
const markers = ['start', 'mouth', 'contact', 'end', 'subtitle', 'gaze', 'prop'] as const
type Marker = (typeof markers)[number]
type Anchor = { contextTime: number; performanceTime: number }
type Edge = { name: Marker; on: boolean; receivedMs: number; videoUs: number; anchor: Anchor }
type Pulse = { frame: number; left: number; right: number }
type Processor = new (options: { track: MediaStreamTrack }) => { readable: ReadableStream<VideoFrame> }
function take<T>(result: Result<T>) {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
function anchor(audio: AudioContext): Anchor {
  const { contextTime = 0, performanceTime = 0 } = audio.getOutputTimestamp()
  return { contextTime, performanceTime }
}

// The gain after this tap defaults to zero. Calibration uses the same samples.
const processor = `
class SampleTap extends AudioWorkletProcessor {
 process(inputs,outputs) {
  const [left,right]=inputs[0]
  if(left&&right) {
   outputs[0][0].set(left)
   outputs[0][1].set(right)
   for(let i=0;i<left.length;i++){
    if(left[i]!==0 || right[i]!==0)this.port.postMessage({frame:currentFrame+i,left:left[i],right:right[i]})
   }
  }
  return true
 }
}
registerProcessor('sample-tap',SampleTap)
`

function schedule(audio: AudioContext, tap: AudioWorkletNode, first: number) {
  const send = (offset: number, values: readonly (readonly [number, number, number])[]) => {
    const pcm = audio.createBuffer(2, values.at(-1)![0] + 1, rate)
    for (const [index, l, r] of values) {
      pcm.getChannelData(0)[index] = l
      pcm.getChannelData(1)[index] = r
    }
    const source = audio.createBufferSource()
    source.buffer = pcm
    source.connect(tap)
    source.start((first + offset) / rate)
  }
  // Separate boundary markers let the reader measure drift without using
  // the dialogue cue as either endpoint of the calibration.
  send(0, [
    [0, 0.125, -0.25],
    [96000, 0.5, -0.1875],
  ])
  const hear = listener()
  let scheduled = 0
  const deliver = (voice: Cue) => {
    scheduled++
    send(voice.span[0] - origin, [
      [0, 0.375, 0.0625],
      [6481 * 800 - voice.span[0], -0.3125, 0.4375],
    ])
    return ok(undefined)
  }
  const occurrence = 'take7/actor/latch/1'
  const unready = transition('dissolve', fixture.a, undefined, fixture.weight)
  if (unready.ok || unready.error.code !== 'cine.notReady') throw Error('Premature dissolve')
  const rejected = hear(cue, occurrence, () => fail('notReady'))
  if (rejected.ok || rejected.error.code !== 'cine.notReady') throw Error('Unready listener accepted')
  const mixed = take(transition('dissolve', fixture.a, fixture.b, fixture.weight))
  const accepted = take(hear(cue, occurrence, deliver))
  const overlap = take(hear(cue, occurrence, deliver))
  const retry = take(hear(cue, occurrence, deliver))
  return { scheduled, accepted, overlap, retry, linear: mixed.linear, views: mixed.views }
}

function paint(ctx: CanvasRenderingContext2D, sample: number, linear: number[], calibrate: boolean) {
  const act = performanceAt(cue, origin + sample)
  ctx.fillStyle = 'black'
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = 'white'
  // The reader samples the top edge of each independently drawn region.
  const patch = (column: number, h = 20) => ctx.fillRect(column * 32 + 4, 12, 24, h)
  if (sample >= 0 && sample < 6000) patch(0)
  if (act?.speaker === 'actor') patch(1, Math.ceil(20 * act.mouth))
  const touching = act?.prop === 'switch' && act.offset >= 24000
  if (touching) patch(2)
  if (sample >= 96000 && sample < 102000) patch(3)
  // A single photodiode at (64, 48) samples all four visible onsets. Mouth
  // and contact use the rendered cue, never a synthetic copy of audio times.
  if (
    calibrate &&
    ((sample >= 0 && sample < 6000) ||
      (act && act.mouth > 0) ||
      (touching && act.offset < 30000) ||
      (sample >= 96000 && sample < 102000))
  )
    ctx.fillRect(4, 36, 120, 24)
  if (act) {
    if (act.subtitle === 'Go') {
      patch(4)
      ctx.fillText(act.subtitle, 132, 48)
    }
    if (act.lookAt === 'guest') patch(5)
    // Move the prop into the contact region only at the authored contact.
    if (act.prop === 'switch') ctx.fillRect(196, touching ? 12 : 36, 24, 20)
    ctx.fillStyle = 'rgb(' + linear.map((v) => Math.round(v * 255)).join(',') + ')'
    patch(7)
  }
}

async function measure(calibrate: boolean) {
  const audio = new AudioContext({ sampleRate: rate, latencyHint: 'interactive' })
  const running = audio.resume()
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  if (calibrate) {
    canvas.style.width = '1024px'
    canvas.style.imageRendering = 'pixelated'
    document.body.style.background = 'black'
  }
  document.body.replaceChildren(canvas)
  const drawing = canvas.getContext('2d', { alpha: false })!
  const stream = canvas.captureStream(0)
  const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack
  const url = URL.createObjectURL(new Blob([processor], { type: 'text/javascript' }))
  let reader: ReadableStreamDefaultReader<VideoFrame> | undefined
  try {
    await running
    if (audio.sampleRate !== rate) throw Error('48 kHz audio context unavailable')
    await audio.audioWorklet.addModule(url)
    const tap = new AudioWorkletNode(audio, 'sample-tap', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      channelCount: 2,
      channelCountMode: 'explicit',
      channelInterpretation: 'discrete',
    })
    const output = audio.createGain()
    output.gain.value = calibrate ? 0.25 : 0
    tap.connect(output).connect(audio.destination)
    const pulses: Pulse[] = []
    tap.port.onmessage = (event: MessageEvent<Pulse>) => pulses.push(event.data)
    const Receiver = (globalThis as typeof globalThis & { MediaStreamTrackProcessor?: Processor })
      .MediaStreamTrackProcessor
    if (!Receiver) throw Error('Missing independent MediaStreamTrackProcessor canvas readback')
    reader = new Receiver({ track }).readable.getReader()
    const surface = document.createElement('canvas')
    surface.width = width
    surface.height = height
    const readback = surface.getContext('2d', { willReadFrequently: true })!
    const edges: Edge[] = []
    let frames = 0,
      swatch: number[] | undefined
    const active = markers.map(() => false)
    async function decode() {
      while (true) {
        const frame = await reader!.read()
        if (frame.done) return
        const receivedMs = performance.now(),
          stamp = anchor(audio)
        try {
          readback.drawImage(frame.value, 0, 0)
          const pixels = readback.getImageData(0, 12, width, 1).data
          frames++
          for (const [i, name] of markers.entries()) {
            const on = pixels[(i * 32 + 16) * 4] > 127
            if (active[i] !== on) {
              edges.push({ name, on, receivedMs, videoUs: frame.value.timestamp, anchor: stamp })
              active[i] = on
            }
          }
          // Keep the edge for timing. Chroma subsampling mixes the border with black,
          // so read the colour in the centre of the flat 24 by 20 patch.
          if (active[4] && !swatch)
            swatch = Array.from(readback.getImageData(240, 22, 1, 1).data.slice(0, 3))
        } finally {
          frame.value.close()
        }
      }
    }
    // AudioContext timestamps give a browser estimate on the performance clock.
    // Measure arrival of decoded pixels separately from the animation callback.
    const decoded = decode()
    const animate = async () => {
      const next = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      const timeout = performance.now() + 3000
      while (anchor(audio).contextTime <= 0 || anchor(audio).performanceTime <= 0) {
        if (performance.now() > timeout) throw Error('No Web Audio output timestamp')
        await next()
      }
      // Use an exactly representable eighth of a second as Web Audio's start time.
      const first = (Math.ceil((audio.currentTime + 0.5) * 8) * rate) / 8
      const delivery = schedule(audio, tap, first)
      let sample = -Infinity
      while (sample < 110400) {
        await next()
        const stamp = anchor(audio)
        const now = stamp.contextTime + (performance.now() - stamp.performanceTime) / 1000
        sample = Math.max(sample, Math.floor(now * rate) - first)
        paint(drawing, sample, delivery.linear, calibrate)
        track.requestFrame()
      }
      await reader!.cancel()
      return { first, delivery }
    }
    const [result] = await Promise.all([animate(), decoded])
    return {
      ...result,
      origin,
      rate,
      frames,
      edges,
      pulses,
      swatch,
      gain: output.gain.value,
      baseLatency: audio.baseLatency,
      outputLatency: audio.outputLatency,
    }
  } finally {
    track.stop()
    reader?.releaseLock()
    URL.revokeObjectURL(url)
    await audio.close()
  }
}

export type AVMeasurement = Awaited<ReturnType<typeof measure>>
const button = document.createElement('button')
button.textContent = 'Start calibration'
document.body.replaceChildren(button)
const result = new Promise<AVMeasurement>((resolve, reject) => {
  button.addEventListener('click', () => measure(button.dataset.emit === 'yes').then(resolve, reject), {
    once: true,
  })
})
Object.assign(globalThis, { measureAV: () => result })
