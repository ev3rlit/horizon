import * as T from 'three'
import { viewport } from '../view'
import { habitats, height, type HabitatId } from '../habitats'
import { species, type SpeciesId } from '../species'
import type { Fighter } from '../battle'
import type { Travel, Encounter, Member } from '../campaign/types'
import type { EncounterRun } from '../encounters'
import { initialMember } from '../content/animals'
import { stories } from '../content/stories'
import { questProgress, reported } from '../content/quests'
import { springs } from '../content/springs'
import { completed, distance, ground, places, rescueParty, type GroundPoint } from './model'
import { scenery } from './props'
import { clearGroup, hamlet } from './models'
import landmarkFile from '../art/hamlet.glb?url'
import { companionGap, walker } from './walk'
import { centers, regions, toWorld } from './world'
import { wildlife } from '../content/wild'
import { footpaths } from './roads'
import { wardrobe } from './wardrobe'
import { warnings } from './warnings'

export type { Spot } from './model'
export { places, spotsFor } from './model'
const battleVenue: Record<Encounter, HabitatId> = {
  mill: 'farm',
  practice: 'farm',
  R1: 'grassland',
  R2: 'riverside',
  R3: 'woodland',
  R4: 'desert',
  R5: 'snowfield',
}
type Mode = 'title' | 'field' | 'ending'

export async function createField(canvas: HTMLCanvasElement) {
  const [view, library] = await Promise.all([viewport(canvas), hamlet(landmarkFile)])
  const walk = walker()
  const roads = footpaths()
  const landscape = new T.Group()
  view.village.add(landscape)
  const decorate = scenery(landscape, library, view.vegetation)
  // Keep each landmark in its authored coordinates. Only the parent group
  // moves it into the pasture, including all its instanced vegetation.
  const districts = regions.map((region) => {
    const group = new T.Group()
    const { x, z } = centers[region]
    group.position.set(x, 0, z)
    view.village.add(group)
    return { group, paint: scenery(group, library, view.vegetation, region) }
  })
  const clothes = wardrobe(view.village, library)
  const warn = warnings(view.warnings)
  let travel: Travel | undefined
  let previous: Mode | 'battle' | undefined
  let endingAt = 0
  const center = new T.Vector3()
  const starters = [initialMember(0), initialMember(1), initialMember(2)]
  function sync(t: Travel) {
    if (t.trip !== travel?.trip) view.reset()
    travel = t
    walk.sync(t, previous === 'title')
  }
  function draw(seconds: number, mode: Mode = 'field', calm = false) {
    if (previous !== mode) {
      if (mode === 'ending') endingAt = seconds
      if (previous === 'battle' || previous === 'title') view.reset()
      previous = mode
    }
    const t = travel,
      title = mode === 'title' || !t,
      ending = mode === 'ending'
    const here = walk.place()
    const open = !title && !ending
    const id = open ? here.region : 'farm'
    const focus = toWorld(id, here)
    const now = calm ? 0 : seconds
    const elapsed = calm ? 7 : Math.max(0, seconds - endingAt)
    landscape.visible = !open
    if (!open) decorate(t, mode, now)
    for (const { group, paint } of districts) {
      group.visible = open
      if (open) paint(t, mode, now)
    }
    clothes.hide()
    view.roads(open ? roads.paint(id, completed(t, 0), true) : undefined)
    view.explore(
      id,
      now,
      calm,
      (aspect) => {
        if (title) {
          const tall = aspect < 0.9
          const half = tall ? Math.max(2.42, 1.53 / aspect) : Math.max(1.58, 2.1 / aspect)
          center.set(tall ? 0.7 : 1.3 - 0.38 * half * aspect, tall ? 0.22 : 1.03, 0.68)
          return { center, angle: -0.075 + 0.022 * Math.sin(0.27 * now), tilt: 0.237, half, close: true }
        }
        if (ending) {
          center.set(0, 0.77, -0.57)
          return {
            center,
            angle: 0.16 * Math.cos(elapsed * 0.28),
            tilt: 0.32,
            half: Math.max(2.8, 4.9 / aspect),
            close: true,
            dusk: true,
          }
        }
        center.set(focus.x, 0.47, focus.z)
        return {
          center,
          angle: 0,
          tilt: 0.77,
          half: Math.max(5.35, 3.6 / aspect),
          close: false,
          dusk: t.ending === 'home' && t.stories.filter((s) => s.step === 'done').length === 7,
        }
      },
      (animals, brush) => {
        const place = habitats[id]
        const local = (x: number, y: number, z: number, region = id) =>
          new T.Vector3(centers[region].x + x, y, centers[region].z + z)
        function seat(
          kind: SpeciesId,
          coat: number,
          x: number,
          z: number,
          yaw: number,
          size: number,
          wave: number,
          moving = 0,
          steps = 0,
          peace = 0.5,
          member?: Member,
          region: HabitatId | null = id,
        ) {
          const toe = !open
            ? new T.Vector3(x, height(place, x, z), z)
            : region
              ? local(x, 0, z, region)
              : new T.Vector3(x, 0, z)
          brush.shade(toe, 0.78 * size, 0.45)
          return animals.seat(
            kind,
            {
              time: now,
              steps: steps * 40,
              moving,
              wave,
              charge: 0,
              release: 0,
              hurt: 0,
              peace,
              down: 0,
            },
            toe,
            yaw,
            size * species[kind].size,
            coat,
            member && clothes.dress(member),
          )
        }
        if (title) {
          seat('hippo', starters[1].coat, 2.89, -1.6, -0.56, 0.85, 0.6, 0, 0, 0.87)
          seat('sheep', starters[2].coat, 0.04, -1.36, 0.62, 0.76, 0.2, 0, 0, 0.91)
          seat('rabbit', starters[0].coat, 1.36, 0.83, -0.58, 1.03, 0.04, 0, 0, 0.15)
          return
        }
        const ids = [t.leader, ...t.lineup.map((s) => s.member).filter((id) => id !== t.leader)]
        const party = ids.map((id) => t.members.find((m) => m.id === id)!)
        if (ending) {
          const group = t.stories.filter((s) => s.step === 'done').length === 7 ? t.members : party
          group.forEach((m, i) => {
            const x = (group.length === 7 ? [0, -2, 1.1, 3.08, -1, -3.1, 2.05] : [0, -1.4, 1.4])[i]
            const d = Math.min(1, elapsed / 6)
            const z = 4.4 * (d - 1) - Math.abs(x) * 0.35 + 0.67
            seat(m.species, m.coat, x, z, -0.1 * x, 0.76, i * 0.83, Number(d < 1), d * 4.4, 0.4, m)
          })
          if (completed(t, 4)) seat('rabbit', 2, 3.78, -3.43, -0.64, 0.5, 0.42)
          for (let i = 0; i < 16; i++) {
            const a = now * 0.57 + i * 4.83
            brush.dot(
              new T.Vector3(Math.cos(a) * 4.74, 0.78 + 0.67 * Math.sin(a * 1.8), Math.sin(a) * 3 - 2),
              0.05,
              '#ffbd49',
              1.32,
            )
          }
          return
        }
        const aim = walk.destination()
        if (aim) {
          const at = new T.Vector3(aim.x, 0.068, aim.z)
          brush.band(at, 0.29 + 0.035 * Math.sin(now * 6), '#ffed9d', 1.3)
          brush.dot(at, 0.065, '#fff9d6', 1.4)
        }
        for (const s of springs) {
          if (t.seen.includes(s.id) || distance(focus, toWorld(s.region, s)) > 25) continue
          for (let i = 0; i < 7; i++) {
            const a = i * 2.4 + now * 0.73
            const y = 0.64 + ((i / 7 + now * 0.41) % 1) * 0.77
            brush.dot(
              local(s.x + 0.45 * Math.cos(a), y, s.z - 0.15 + 0.36 * Math.sin(a), s.region),
              0.047 + 0.02 * Math.sin(i * 4 + now * 3),
              '#fff4a6',
              1.7,
            )
          }
        }
        const { moving, steps } = walk
        for (const [i, ally] of party.entries()) {
          const p = walk.sample(i * companionGap)
          seat(
            ally.species,
            ally.coat,
            p.x,
            p.z,
            p.facing,
            0.56,
            i * 0.67,
            moving,
            steps,
            0.42 * (1 - moving),
            ally,
            null,
          )
          if (!i) brush.band(new T.Vector3(p.x, 0.055, p.z), 0.52, '#fff1ad', 0.92)
        }
        for (const [i, animal] of wildlife.entries()) {
          const spot = toWorld(animal.region, animal)
          const range = distance(focus, spot)
          if (range > 24) continue
          // The grazing circle stays inside interaction range of the animal's
          // den. At close quarters the animal stops and watches the leader.
          const phase = i * 2.4 + now * 0.7
          const roam = calm ? 0 : T.MathUtils.smoothstep(range, 1.5, 3.7)
          const x = spot.x + Math.sin(phase) * roam * 0.56
          const z = spot.z + Math.sin(2 * phase) * roam * 0.24
          const yaw =
            range < 2.6
              ? Math.atan2(focus.x - x, focus.z - z)
              : Math.atan2(Math.cos(phase), Math.cos(phase * 2) * 0.86)
          seat(
            animal.species,
            animal.coat,
            x,
            z,
            yaw,
            0.63,
            i * 0.79,
            roam * 0.38,
            now * 0.46,
            0.44,
            undefined,
            null,
          )
          if (!t.seen.includes(animal.id)) brush.band(new T.Vector3(x, 0.055, z), 0.61, '#ffe5a1', 0.81)
        }
        // Guest appearances borrow the same companion, including their outfits.
        const guests = t.members.filter((m) => !ids.includes(m.id))
        const resting = guests.filter((m) => {
          const story = stories.find((s) => s.id === m.id && s.region === id)
          const state = t.stories.find((s) => s.id === m.id)
          const next =
            story &&
            state?.step !== 'done' &&
            walk.spots().find((s) => s.id === story.spots[state?.stage ?? 0])
          if (!next || distance(next, here) > 2.18) return true
          const p = ground(id, completed(t, 0)).move(next, { x: next.x + 0.92, z: next.z + 0.39 })
          seat(m.species, m.coat, p.x, p.z, -0.62, 0.56, m.id * 0.55, 0, 0, 0.24, m)
          return false
        })
        if (distance(focus, centers.farm) < 31) {
          resting.forEach((m, i) =>
            seat(
              m.species,
              m.coat,
              -6.47 + i * 1.27,
              -2.87,
              -0.35 + i * 0.27,
              0.53,
              i * 0.85,
              0,
              0,
              1,
              m,
              'farm',
            ),
          )
          if (completed(t, 4))
            seat('rabbit', 2, -8.04, -3.39, 0.55, 0.46, 0.72, 0, 0, 0.5, undefined, 'farm')
          if (
            !t.history.some((r) => r.input.quest === 'Q01' && r.end === 'won') &&
            !reported(t, 'Q01')
          ) {
            seat('rabbit', 0, 6.8, -1.36, 0.82, 0.45, 0.8, 0, 0, 0.5, undefined, 'farm')
            seat('rabbit', 2, 7.24, 1.26, -0.67, 0.45, 1, 0, 0, 0.5, undefined, 'farm')
          }
        }
        if (distance(focus, centers.grassland) < 31 && !t.members.some((m) => m.id === 3))
          seat('llama', 3, 5.53, 0.25, -0.97, 0.86, 0.46, 0, 0, 0.5, undefined, 'grassland')
        for (const [i, p] of rescueParty(t, here).entries()) {
          seat(
            i === 2 ? 'sheep' : 'rabbit',
            i === 0 ? 2 : 0,
            p.x,
            p.z,
            p.facing,
            0.29,
            i * 0.55,
            t.puzzle?.values.length ? moving : 0,
            steps,
          )
        }
        if (
          id === 'farm' &&
          t.ending === 'home' &&
          t.stories.filter((s) => s.step === 'done').length === 7
        ) {
          for (let i = 0; i < 7; i++)
            brush.dot(local(-6 + i, 0.87 + Math.sin(i + now) * 0.2, -2.4), 0.14, '#ffe28b', 1.5)
        }
        if (id === 'riverside' && t.members.some((m) => m.id === 5)) {
          for (const x of [0, 2]) {
            const c = local(x + 0.42, 0.134 + 0.06 * Math.sin(now * 2.2 + x), -2)
            const tone = completed(t, 5) ? '#ffe485' : '#81f2ff'
            brush.stroke(c, c.clone().add(new T.Vector3(-0.78, 0, 0)), 0.042, tone, 1.3)
            for (const d of [-1, 1])
              brush.stroke(c, c.clone().add(new T.Vector3(-0.25, 0, d * 0.23)), 0.056, tone, 1.45)
          }
        }
        const dial = questProgress(t, 'Q07')?.puzzle
        if (id === 'desert' && (reported(t, 'Q07') || dial)) {
          const panels = places.desert.filter((p) => p.id.startsWith('panel') || p.id === 'R4')
          for (let i = 0; i < 3; i++) {
            const a = panels[i],
              b = panels[i + 1]
            const aligned = reported(t, 'Q07') || Number(dial?.values[i]) === i + 1
            const turn = ((Number(dial?.values[i]) || 0) * Math.PI) / 2
            const origin = local(a.x, 1.25, a.z - 0.62)
            const aim = aligned
              ? local(b.x, 1.25, b.z - 0.62)
              : origin.clone().add(new T.Vector3(Math.sin(turn), 0, -Math.cos(turn)))
            brush.stroke(origin, aim, 0.033, aligned ? '#ffeb85' : '#ffd89a', aligned ? 1.2 : 0.8)
          }
        }
        if (id === 'grassland' && !completed(t, 3)) {
          brush.stroke(local(-5.1, 0.44, -2.68), local(-2.8, 0.44, -2.68), 0.025, '#ff9045', 0.85)
        }
      },
    )
  }
  function aimWorld(target: GroundPoint) {
    const animal = wildlife.find((a) => distance(toWorld(a.region, a), target) < 0.94)
    if (animal) walk.walkTo({ x: animal.x, z: animal.z + 1 }, animal.region)
    else walk.aim(target)
  }
  function tick(run: EncounterRun) {
    view.step(run, battleVenue[run.input.encounter])
  }
  function battle(run: EncounterRun, seconds = run.frame / 60, calm = false) {
    if (previous !== 'battle') view.reset()
    previous = 'battle'
    warn(run.hazards(), run.frame)
    const beat = run.moments.findLast((m) => m.kind === 'step' && run.frame - m.frame < 12)
    const stamp = beat
      ? (u: Fighter) =>
          run.actorKey(u.body.actor.id) === beat.actor
            ? Math.sin((Math.PI * (run.frame - beat.frame)) / 12)
            : 0
      : undefined
    view.render(run, {
      seconds,
      calm,
      observation: { mode: 'tactical', adaptive: true, element: 'ice', actor: -1 },
      stamp,
      dt: 1 / 60,
      after: 0,
      director: false,
      habitat: battleVenue[run.input.encounter],
    })
  }
  return {
    sync,
    draw,
    tick,
    battle,
    place: walk.place,
    spots: walk.spots,
    nearby: walk.nearby,
    walking: walk.walking,
    stop: walk.stop,
    walkTo: walk.walkTo,
    aim(x: number, y: number) {
      const target = view.groundAt(x, y)
      if (target) aimWorld(target)
    },
    step: (dx: number, dz: number, dt: number) => walk.step(dx, dz, dt, view.angle()),
    project: (p: GroundPoint, region = walk.place().region) =>
      view.projectGround(toWorld(region, p), 0.84),
    destination: walk.destination,
    aimWorld,
    angle: view.angle,
    projectBattle: (f: Fighter) => view.project(f, view.top(f) + 0.15),
    reset: view.reset,
    rotate: view.rotate,
    photograph: view.photograph,
    dispose() {
      roads.dispose()
      clearGroup(view.village)
      library.dispose()
      clearGroup(view.warnings)
      view.dispose()
    },
  }
}
