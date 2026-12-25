/**
 * Add offline audio rendering to the CLI.
 * @module
 */
import { z } from 'zod'
import { connectAudio } from './core-audio-graph.js'
import {
  type AudioPort,
  type EngineIssue,
  EngineFault,
  asIssue,
  issue,
  milliseconds,
  ok,
  runTask,
  task,
  timeout,
  using,
} from './core.js'
import { prepareRender, renderArgs, renderReport, updates } from './audio-timeline.js'
import { runFile } from './contracts.js'
import { located } from './input.js'
import { mixSchemas } from './music-mix.js'
import { unwrap } from './protocol.js'
import { operation, type Resource } from './registry.js'

type Format = Readonly<{ sampleRate: number; frames: number; channels: number }>
type AudioReadback = Readonly<{
  sampleRate: number
  length: number
  numberOfChannels: number
  getChannelData(channel: number): Float32Array
}>
type Session<Clip extends object> = Readonly<{
  context: AudioPort<Clip> & { readonly length: number; startRendering(): Promise<AudioReadback> }
  recordings: Readonly<Record<string, Clip>>
  release?(): void | Promise<void>
}>
/** Supply a fresh offline context and trusted clips. Asset IDs are not file names. */
export type OfflineAudioHost<Clip extends object> = (
  request: Format & {
    readonly assets: readonly string[]
    readonly signal: AbortSignal
  },
) => Session<Clip> | Promise<Session<Clip>>

const pcm = mixSchemas['mixed-pcm']
type Rendered = { report: z.output<typeof renderReport>; pcm?: z.output<typeof pcm> }
function invalidBuffer(context: EngineIssue['context'] = {}): never {
  throw new EngineFault(issue('audio.buffer', { phase: 'effect', context }))
}
function readback(data: AudioReadback, format: Format, copy: boolean) {
  if (
    data.length !== format.frames ||
    data.sampleRate !== format.sampleRate ||
    data.numberOfChannels !== format.channels
  )
    invalidBuffer()
  let peak = 0,
    overloads = 0
  const channels: number[][] = []
  for (let c = 0; c < format.channels; c++) {
    const values = data.getChannelData(c)
    if (values.length !== format.frames) invalidBuffer({ channel: c })
    for (let i = 0; i < values.length; i++) {
      const level = Math.abs(values[i])
      if (!Number.isFinite(level)) invalidBuffer({ channel: c, frame: i })
      if (level > 1) overloads++
      peak = Math.max(peak, level)
    }
    if (copy) channels.push(Array.from(values))
  }
  return { peak, overloads, channels }
}

type Take = Awaited<ReturnType<typeof prepareRender>>

function renderTake<Clip extends object>(
  open: OfflineAudioHost<Clip>,
  take: Take,
  format: Format,
  copy: boolean,
) {
  const { plan, initial, events, at, fadeAt, duration } = take
  // Register the acquired host first. The task disposes connections in
  // reverse order even when rendering fails or acquisition finishes late.
  return using<Session<Clip>, Rendered>(
    async ({ signal }) => {
      try {
        return await open({ ...format, assets: [...plan.assets], signal })
      } catch (error) {
        throw new EngineFault(asIssue(error, 'effect', 'audio.open'))
      }
    },
    async (host, { signal, defer }) => {
      const { context, recordings } = host
      if (context.length !== format.frames || context.sampleRate !== format.sampleRate) invalidBuffer()
      const player = unwrap(connectAudio(plan, context, recordings))
      defer(() => unwrap(player.close()))
      unwrap(player.start(initial, at))
      for (const [i, row] of events.entries()) {
        const updated = player.update(row.controls, row.at, row.immediate)
        if (!updated.ok) throw new EngineFault({ ...updated.error, path: [i, ...updated.error.path] })
      }
      if (fadeAt !== undefined) {
        const fading = player.fade(fadeAt, duration)
        if (!fading.ok)
          throw new EngineFault({
            ...fading.error,
            path: ['arguments', fading.error.code === 'audio.duration' ? 'fadeDuration' : 'fadeAt'],
          })
      }
      try {
        const buffer = await context.startRendering()
        signal.throwIfAborted()
        const { peak, overloads, channels } = readback(buffer, format, copy)
        return ok({
          report: {
            id: plan.ir.id,
            assets: [...plan.assets],
            ...format,
            updates: events.length,
            peak,
            overloads,
          },
          ...(copy && { pcm: { sampleRate: format.sampleRate, channels } }),
        })
      } catch (error) {
        throw new EngineFault(asIssue(error, 'effect', 'audio.render'))
      }
    },
    (host) => host.release?.(),
  )
}

export function offlineAudio<Clip extends object>(open: OfflineAudioHost<Clip>): Resource {
  return {
    kind: 'soundscape',
    summary: 'Render an audio graph with an explicitly provided offline audio context',
    schemas: { 'audio-updates': updates, 'audio-render-report': renderReport },
    operations: [
      operation({
        ...runFile,
        verb: 'render',
        summary:
          'Render a bounded offline take with an initial mix, scheduled changes and optional fade',
        args: renderArgs,
        conditions: [{ when: 'fadeDuration', then: { require: ['fadeAt'] } }],
        result: z.union([renderReport, pcm, z.strictObject({ report: renderReport, pcm })]),
        async run({ env }, args) {
          const take = await prepareRender(env, args)
          const { doc, changes } = take
          const format = {
            sampleRate: args.sampleRate ?? 48000,
            frames: args.frames,
            channels: args.channels ?? 2,
          }
          const copy = args.emit === 'pcm' || args.emit === 'render'
          const result = await runTask<Rendered>(
            task('audio.render', timeout(milliseconds(env.timeoutMs ?? 10000))),
            {
              mode: 'read',
              run: renderTake(open, take, format, copy),
            },
            { signal: env.signal },
          )
          const value = located(
            (error) => {
              if (error.path[0] === 'parts') return doc.diagnose(error)
              if (changes && typeof error.path[0] === 'number') return changes.diagnose(error)
              return []
            },
            () => unwrap(result),
          )
          return args.emit === 'render' ? value : args.emit === 'pcm' ? value.pcm : value.report
        },
      }),
    ],
  }
}
