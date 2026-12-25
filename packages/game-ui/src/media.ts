import type { ResourceLease, TransitionHost } from '../../engine/src/context/index.js'
import { releaseOnce } from '../../engine/src/subscription.js'

export type MediaSource =
  | { kind: 'font'; local: string[]; sample: string }
  | { kind: 'image'; url: string }
  | { kind: 'voice'; url: string }
export type MediaAsset =
  | { kind: 'font'; id: string; family: string; face?: FontFace }
  | { kind: 'image'; id: string; image: HTMLImageElement }
  | { kind: 'voice'; id: string; clip: AudioBuffer }
export type MediaEvent = { action: 'acquire' | 'release' | 'start' | 'end'; key: string; id: string }
let generation = 0

/** Browser resources are supplied by a trusted resolver. The document only
 * contains logical names, never URLs, HTML, FontFaces or live audio handles. */
export function browserMedia(
  resolve: (key: string, id: string) => MediaSource,
  observe?: (event: MediaEvent) => void,
) {
  let closed = false
  let audio: AudioContext | undefined
  const playing = new Map<AudioBufferSourceNode, () => void>()
  function lease(key: string, value: MediaAsset, release: () => void): ResourceLease<MediaAsset> {
    observe?.({ action: 'acquire', key, id: value.id })
    return {
      value,
      release: releaseOnce(() => {
        release()
        observe?.({ action: 'release', key, id: value.id })
      }),
    }
  }
  const host: TransitionHost<MediaAsset> = {
    now: () => performance.now(),
    boundary: (signal) =>
      new Promise((done, reject) => {
        signal.throwIfAborted()
        const id = requestAnimationFrame(() => {
          signal.removeEventListener('abort', cancel)
          done()
        })
        function cancel() {
          cancelAnimationFrame(id)
          reject(signal.reason)
        }
        signal.addEventListener('abort', cancel, { once: true })
      }),
    async load(key, id, signal) {
      if (closed) throw Error('Closed media host')
      signal.throwIfAborted()
      const source = resolve(key, id)
      if (source.kind === 'font') {
        const local = source.local.map((name) => 'local(' + JSON.stringify(name) + ')').join(',')
        if (!local) {
          await document.fonts.load('16px system-ui', source.sample)
          return lease(key, { kind: 'font', id, family: 'system-ui, sans-serif' }, () => {})
        }
        const name = 'EverlightFace' + ++generation
        const face = await new FontFace(name, local).load()
        signal.throwIfAborted()
        document.fonts.add(face)
        try {
          await document.fonts.load('16px ' + name, source.sample)
          if (!document.fonts.check('16px ' + name, source.sample)) throw Error('Unreadable font ' + id)
          return lease(key, { kind: 'font', id, family: name + ', system-ui, sans-serif', face }, () =>
            document.fonts.delete(face),
          )
        } catch (error) {
          document.fonts.delete(face)
          throw error
        }
      }
      if (source.kind === 'image') {
        const image = new Image()
        image.src = source.url
        await image.decode()
        return lease(key, { kind: 'image', image, id }, () => image.removeAttribute('src'))
      }
      const response = await fetch(source.url, { signal })
      if (!response.ok) throw Error('Voice unavailable ' + id)
      // Decode off the output device. Playback is unlocked by a user gesture.
      const clip = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(
        await response.arrayBuffer(),
      )
      if (!clip.length) throw Error('Empty voice ' + id)
      return lease(key, { kind: 'voice', id, clip }, () => {})
    },
  }
  async function play(held: ResourceLease<MediaAsset>) {
    const asset = held.value
    try {
      if (asset.kind !== 'voice') throw Error('Expected a voice')
      if (closed) throw Error('Closed media host')
      const context = (audio ??= new AudioContext())
      await context.resume()
      if (closed) throw Error('Closed media host')
      const player = context.createBufferSource()
      player.buffer = asset.clip
      player.connect(context.destination)
      await new Promise<void>((done, reject) => {
        const finish = releaseOnce(() => {
          player.onended = null
          playing.delete(player)
          player.disconnect()
          observe?.({ action: 'end', key: 'voice', id: asset.id })
          done()
        })
        player.onended = finish
        try {
          player.start()
          playing.set(player, finish)
          observe?.({ action: 'start', key: 'voice', id: asset.id })
        } catch (error) {
          player.disconnect()
          reject(error)
        }
      })
    } finally {
      held.release()
    }
  }
  return {
    host,
    play,
    get playing() {
      return playing.size
    },
    async dispose() {
      if (closed) return
      closed = true
      for (const [player, finish] of playing) {
        player.stop()
        finish()
      }
      await audio?.close()
    },
  }
}

/** Detect the browser's missing-glyph box without assuming every script has
 * one width. This is a diagnostic, not a linguistic or shaping review. */
export function missingGlyphs(text: string, font: string, locale: string) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 96
  const context = canvas.getContext('2d', { willReadFrequently: true })!
  context.font = font
  context.textBaseline = 'middle'
  function pixels(cluster: string) {
    context.clearRect(0, 0, 96, 96)
    context.fillText(cluster, 8, 48)
    return context.getImageData(0, 0, 96, 96).data
  }
  const missing = pixels(String.fromCodePoint(0x10ffff))
  const result = new Set<string>()
  for (const { segment } of new Intl.Segmenter(locale, { granularity: 'grapheme' }).segment(text)) {
    if (!segment.trim()) continue
    const glyph = pixels(segment)
    if (!glyph.some((v) => v !== 0) || glyph.every((v, i) => v === missing[i])) result.add(segment)
  }
  return [...result]
}
