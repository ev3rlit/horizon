import wind from '../studio/assets/field-audio/wind.ogg?url'
import water from '../studio/assets/field-audio/water.ogg?url'
import { chargeRatio, type Battle, type Cue } from './battle'
import type { Habitat } from './habitats'
import { kindOf, sizeFor } from './herd'
import { species } from './species'
import { recipes, sampleRate } from './voices'

// A quiet place first. The recorded wind and stream never stop; birds and
// insects fall silent while energy is flying and come back afterwards.
// Limits use real time, so fast-forward does not stack full-scale hits.
type SoundFrame = Pick<Battle,'fighters'|'events'|'frame'>
const beds = { wind: { url: wind, seam: 4 }, water: { url: water, seam: 3 } }
type Bed = keyof typeof beds
export function sound(enabled: boolean, onError: () => void) {
  let ambience = 1, effects = 1
  let mixer: AudioContext | undefined
  let master: GainNode, air: GainNode
  let place: Habitat | undefined
  let fight: SoundFrame | undefined
  let timer = 0
  let loud = 0
  let mark = 0
  const samples = new Map<string, Float32Array<ArrayBuffer>>()
  const bank = new Map<string, AudioBuffer>()
  const tracks = new Map<Bed, AudioBuffer>()
  const levels = new Map<Bed, GainNode>()
  const live = new Set<AudioBufferSourceNode>()
  const looping = new Set<AudioBufferSourceNode>()
  const rested = new Map<string, number>()
  const charging = new WeakSet<object>()

  function silence() {
    clearInterval(timer)
    timer = 0
    for (const voice of [...live, ...looping]) voice.stop()
    live.clear()
    looping.clear()
    levels.clear()
  }
  function failed() {
    silence()
    enabled = false
    onError()
  }
  /** Overlap the end of a recording with its own start. */
  function loop(bed: Bed) {
    const track = tracks.get(bed), context = mixer!
    if (!track || levels.has(bed)) return
    const level = context.createGain()
    level.gain.value = 0
    level.connect(air)
    levels.set(bed, level)
    const { seam } = beds[bed]
    const lap = (at: number, offset: number) => {
      if (levels.get(bed) !== level) return
      const source = context.createBufferSource(), fade = context.createGain()
      const length = track.duration - offset
      source.buffer = track
      fade.gain.setValueAtTime(0, at).linearRampToValueAtTime(1, at + seam)
      fade.gain.setValueAtTime(1, at + length - seam).linearRampToValueAtTime(0, at + length)
      source.connect(fade).connect(level)
      looping.add(source)
      source.start(at, offset)
      const next = at + length - seam
      source.onended = () => looping.delete(source)
      setTimeout(() => lap(next, 0), Math.max(0, (next - context.currentTime - 1) * 1000))
    }
    lap(context.currentTime + 0.02, 0)
  }
  function balance() {
    if (!mixer || !place) return
    const t = mixer.currentTime
    for (const [bed, level] of levels) level.gain.setTargetAtTime(place.sound[bed] * (bed === 'wind' ? 0.5 : 0.42), t, 1.2)
    air.gain.setTargetAtTime((1 - 0.45 * loud) * ambience, t, loud > 0.3 ? 0.2 : 1.6)
  }
  function perform(name: string) {
    const wave = samples.get(name) ?? recipes[name]()
    samples.set(name, wave)
    return wave
  }
  function render(name: string) {
    const known = bank.get(name)
    if (known) return known
    const wave = perform(name)
    const buffer = mixer!.createBuffer(1, wave.length, sampleRate)
    buffer.copyToChannel(wave, 0)
    samples.delete(name)
    bank.set(name, buffer)
    return buffer
  }
  /** Synthesis needs no audio device: it runs before the first gesture, one voice at a time. */
  function rehearse(names = Object.keys(recipes)) {
    const [name, ...rest] = names
    if (!name) return
    if (!bank.has(name)) perform(name)
    setTimeout(() => rehearse(rest), 24)
  }
  function voice(name: string, level: number, { pan = 0, speed = 1 } = {}) {
    if (!mixer || !enabled || document.hidden || live.size >= 16) return
    const buffer = render(name)
    const source = mixer.createBufferSource(), gain = mixer.createGain(), panner = mixer.createStereoPanner()
    source.buffer = buffer
    source.playbackRate.value = speed
    gain.gain.value = level * (name.startsWith('bird-') || name==='insects' ? ambience : effects)
    panner.pan.value = Math.max(-0.8, Math.min(0.8, pan))
    source.connect(gain).connect(panner).connect(master)
    live.add(source)
    source.onended = () => live.delete(source)
    source.start()
  }
  /** One voice per kind within its rest time. */
  function once(kind: string, rest: number, play: () => void) {
    const now = mixer!.currentTime
    if (now < (rested.get(kind) ?? 0)) return
    rested.set(kind, now + rest)
    play()
  }
  const random = Math.random
  /** Life around the herd, several times a second at most. */
  function idle() {
    if (!mixer || !place || document.hidden || !enabled) return
    loud = Math.max(0, loud - 0.16)
    balance()
    const calm = 1 - loud
    const { birds, insects } = place.sound
    if (random() < birds * 0.17 * calm * calm) voice('bird-' + Math.floor(random() * 3), 0.05 + 0.07 * random(), { pan: random() * 1.6 - 0.8, speed: 0.86 + random() * 0.3 })
    if (random() < insects * 0.13 * calm) voice('insects', 0.035 * insects, { pan: random() * 1.4 - 0.7, speed: 0.92 + random() * 0.16 })
    if (fight && random() < 0.045 * calm) {
      const near = fight.fighters.filter((u) => u.hp)
      const u = near[Math.floor(random() * near.length)]
      if (u) once('call', 3.2, () => voice('call-' + species[kindOf(u)].call, 0.17, { pan: u.x / 620, speed: (0.92 + random() * 0.16) / sizeFor(u) ** 0.35 }))
    }
  }
  function play() {
    if (!mixer || !enabled || document.hidden) return
    loop('wind')
    loop('water')
    balance()
    if (!timer) timer = window.setInterval(idle, 420)
  }
  function unlock() {
    if (!enabled) return
    if (!mixer) {
      try {
        const context = (mixer = new AudioContext())
        const limiter = context.createDynamicsCompressor()
        limiter.threshold.value = -10
        limiter.ratio.value = 8
        limiter.connect(context.destination)
        master = context.createGain()
        master.gain.value = 0.85
        master.connect(limiter)
        air = context.createGain()
        air.connect(limiter)
        for (const bed of Object.keys(beds) as Bed[])
          // A browser without this codec still gets every other sound.
          fetch(beds[bed].url).then((r) => r.arrayBuffer()).then((data) => context.decodeAudioData(data)).then((track) => {
            tracks.set(bed, track)
            play()
          }, () => {})
      } catch {
        failed()
        return
      }
    }
    if (mixer.state === 'suspended') void mixer.resume().catch(failed)
    play()
  }
  function step(battle: SoundFrame) {
    fight = battle
    if (!mixer || !enabled || !place) return
    for (const u of battle.fighters) {
      const charge = u.hp ? chargeRatio(u, battle.frame) : 0
      const pan = u.x / 620
      if (!charge) charging.delete(u)
      else if (!charging.has(u)) {
        charging.add(u)
        const kind = species[kindOf(u)]
        // The joke of the game: an everyday call, then a weapon of war.
        if (u.animal.spell[0].form === 'beam') {
          const seconds = Math.max(0.35, ((u.skillEnd || u.release) - battle.frame) / 60)
          once('laser-call', 1.6, () => voice('call-' + kind.call, 0.4, { pan, speed: Math.max(1, 0.8 / seconds) }))
          once('charge', 0.7, () => voice('charge', 0.2, { pan, speed: Math.min(3, Math.max(0.6, 1.6 / seconds)) }))
        } else if (u.skillEnd) once('charge', 0.7, () => voice('charge', 0.1, { pan, speed: 0.8 }))
      }
      const stride = Math.floor(u.steps / 14)
      if (u.hp && u.steps && stride !== marks.get(u)) {
        marks.set(u, stride)
        once('step', 0.09, () => voice('step-' + place!.sound.step, 0.1 * Math.min(1.4, sizeFor(u)), { pan, speed: (0.9 + 0.2 * (stride % 3) * 0.5) / sizeFor(u) }))
      }
    }
    for (const cue of battle.events) hear(cue)
    if (battle.frame - mark > 6) {
      mark = battle.frame
      balance()
    }
  }
  const marks = new WeakMap<object, number>()
  function hear(cue: Cue) {
    const pan = cue.to.x / 620, vary = 0.9 + (cue.unit % 5) * 0.05
    const heavy = (amount: number) => (loud = Math.min(1, loud + amount))
    if (cue.kind === 'beam') once('beam', 0.12, () => (heavy(0.5), voice('laser', 0.62, { pan: cue.from.x / 620, speed: vary })))
    else if (cue.kind === 'fall') once('fall', 0.2, () => (heavy(1), voice(cue.element === 'bolt' ? 'thunder' : 'explosion', 0.8, { pan, speed: vary })))
    else if (cue.kind === 'clash') once('fall', 0.2, () => (heavy(0.5), voice('explosion', 0.38, { pan, speed: 1.25 })))
    else if (cue.kind === 'burst') once('burst', 0.15, () => (heavy(0.4), voice(cue.element === 'gravity' ? 'gravity' : 'explosion', 0.4, { pan, speed: 1.1 * vary })))
    else if (cue.ward === 'break') once('break', 0.18, () => voice('break', 0.4, { pan }))
    else if (cue.ward === 'absorb' && cue.amount) once('ward', 0.09, () => (heavy(0.1), voice('shield', 0.3, { pan, speed: vary })))
    else if (cue.kind === 'link') once('link', 0.12, () => (heavy(0.2), voice('hit-bolt', 0.34, { pan, speed: vary * 1.1 })))
    else if (cue.kind === 'skill') once('skill', 0.3, () => voice(cue.element === 'gravity' ? 'gravity' : 'gust', 0.3, { pan, speed: vary }))
    else if (cue.kind === 'cast') once('cast', 0.1, () => (heavy(0.08), voice('release', 0.2, { pan, speed: vary })))
    else if (cue.kind === 'hit' || cue.kind === 'pulse') once('hit', 0.08, () => (heavy(0.15), voice('hit-' + cue.element, 0.36, { pan, speed: vary })))
  }
  if (enabled) rehearse()
  document.addEventListener('visibilitychange', () => (document.hidden ? silence() : play()))
  return {
    unlock,
    step,
    /** Where the herd stands now; changes the wind, water and wildlife. */
    settle(habitat: Habitat, battle?: SoundFrame) {
      place = habitat
      fight = battle
      balance()
    },
    volumes(nature: number, cues: number) {
      ambience = nature
      effects = cues
      balance()
    },
    get enabled() {
      return enabled
    },
    toggle() {
      enabled = !enabled
      if (enabled) unlock()
      else silence()
    },
    pick: () => voice('pick', 0.4),
    /** Nothing is announced: the last echo fades and the birds return. */
    end() {
      loud = Math.min(loud, 0.5)
    },
  }
}
