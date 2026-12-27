import { chargeRatio, type Battle, type Cue, type Outcome } from '../battle'
import type { Side } from '../cards'
import type { Position } from '../flight'
import type { Element } from '../spell'
import { coatOf, species, speciesOf, type SpeciesId } from '../species'

// A viewport receives values only. Never send an actor, a lease or a reference to the GAS world.
export type GameFrame = {
  seed: number
  round: number
  frame: number
  outcome?: Outcome
  fighters: {
    x: number
    z: number
    name: string
    kind: SpeciesId
    coat: number
    side: Side
    size: number
    heading: number
    wave: number
    steps: number
    hp: number
    maxHp: number
    charge: number
    fallen: number
    lastCast: number
    lastHit: number
    elite: boolean
  }[]
  missiles: (Position & {
    id: number
    previous: Position
    element: Element
    side: Side
    radius: number
  })[]
  fields: { center: Position; radius: number; element: Element }[]
  events: Cue[]
}

const location = ({ x, y, z }: Position) => ({ x, y, z })

export function project(fight: Battle): GameFrame {
  const { frame, seed, round, outcome } = fight
  return {
    frame,
    seed,
    round,
    outcome,
    fighters: fight.fighters.map((u) => {
      const {
        animal,
        side,
        x,
        z,
        radius,
        heading,
        wave,
        steps,
        hp,
        maxHp,
        fallen,
        lastCast,
        lastHit,
        elite,
      } = u
      const kind = speciesOf(animal, side)
      return {
        x,
        z,
        name: animal.name,
        kind,
        coat: coatOf(animal, side),
        side,
        size: (radius / 27) * 1.02 * species[kind].size,
        heading,
        wave,
        steps,
        hp,
        maxHp,
        charge: hp ? chargeRatio(u, frame) : 0,
        fallen,
        lastCast,
        lastHit,
        elite,
      }
    }),
    missiles: fight.missiles.map((m) => ({
      ...location(m),
      id: m.id,
      previous: location(m.previous),
      element: m.cast.node.elements[0],
      side: m.cast.source.side,
      radius: m.radius,
    })),
    fields: fight.fields.map((f) => ({
      center: location(f.center),
      radius: f.radius,
      element: f.cast.node.elements[0],
    })),
    events: fight.events.map(({ kind, source, ward, elements, element, from, to, amount, unit }) => ({
      kind,
      source,
      ward,
      elements: [...elements],
      element,
      from: location(from),
      to: location(to),
      amount,
      unit,
    })),
  }
}
