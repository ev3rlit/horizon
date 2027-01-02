import { key, random, type Block } from './district'

// The surveyed roof height is the top of the occupied shaft. Other volumes
// occupy the same lot and step towards the street below that roof.
type Profile = 'slab' | 'terrace' | 'shoulder' | 'plinth' | 'stairs' | 'notch'
type Finish =
  'limestone' | 'precast' | 'bronze' | 'zinc' | 'terracotta' | 'mirrored' | 'smoke' | 'porcelain'
type Rhythm = 'strip' | 'paired' | 'triplet' | 'gallery' | 'punched' | 'grid' | 'piers'
type Elevation = [Profile, Finish, Rhythm]
const frontage: Record<string, Elevation> = {
  A1: ['slab', 'smoke', 'paired'],
  A2: ['terrace', 'zinc', 'strip'],
  A3: ['shoulder', 'mirrored', 'triplet'],
  A3L: ['stairs', 'bronze', 'gallery'],
  A3R: ['slab', 'smoke', 'paired'],
  A4: ['notch', 'precast', 'piers'],
  A5: ['plinth', 'zinc', 'strip'],
  B1: ['slab', 'precast', 'piers'],
  B2: ['terrace', 'mirrored', 'strip'],
  B3: ['slab', 'limestone', 'strip'],
  B4: ['slab', 'porcelain', 'piers'],
  B5: ['notch', 'bronze', 'gallery'],
  B6: ['shoulder', 'smoke', 'triplet'],
  B7: ['slab', 'smoke', 'grid'],
  B8: ['slab', 'bronze', 'strip'],
  B9: ['plinth', 'smoke', 'gallery'],
  B10: ['shoulder', 'mirrored', 'strip'],
  B11: ['slab', 'porcelain', 'paired'],
  C1: ['slab', 'limestone', 'paired'],
  C2: ['slab', 'porcelain', 'piers'],
  C3: ['slab', 'precast', 'punched'],
  C4: ['terrace', 'porcelain', 'triplet'],
  C5: ['slab', 'precast', 'punched'],
  C6: ['slab', 'limestone', 'punched'],
  C7: ['slab', 'zinc', 'strip'],
  C8: ['stairs', 'smoke', 'gallery'],
  F1: ['slab', 'smoke', 'piers'],
  F2: ['notch', 'smoke', 'gallery'],
  F3: ['slab', 'zinc', 'paired'],
  F4: ['shoulder', 'bronze', 'paired'],
  F5: ['plinth', 'precast', 'triplet'],
}
const streets: Elevation[] = [
  ['terrace', 'limestone', 'triplet'],
  ['plinth', 'bronze', 'gallery'],
  ['slab', 'mirrored', 'paired'],
  ['notch', 'precast', 'piers'],
  ['shoulder', 'smoke', 'strip'],
  ['slab', 'zinc', 'gallery'],
  ['stairs', 'porcelain', 'punched'],
  ['slab', 'terracotta', 'paired'],
  ['slab', 'limestone', 'punched'],
  ['shoulder', 'bronze', 'triplet'],
  ['terrace', 'mirrored', 'strip'],
  ['slab', 'smoke', 'gallery'],
]
export function elevation(b: Block) {
  const roll = random(key((b.lot ?? b.id) + '.street'))()
  const [profile, finish, rhythm] = frontage[b.lot ?? b.id] ?? streets[Math.floor(roll * streets.length)]
  if (b.style === 'brick') return { profile, finish: 'terracotta', rhythm: 'paired' } as const
  if (b.style === 'core') return { profile: 'slab', finish: 'precast', rhythm: 'punched' } as const
  if (b.style === 'base')
    return { profile: 'slab', finish: finish === 'mirrored' ? 'zinc' : finish, rhythm: 'strip' } as const
  return { profile, finish, rhythm }
}

export function masses(b: Block): Block[] {
  const { profile } = elevation(b)
  if (profile === 'slab' || b.width < 10 || b.height < 14 || b.bays < 5) return [b]
  const r = random(key(b.id + '.lot'))
  const flip = r() < 0.5
  const floors = Math.max(1, Math.round(b.height / 3.5))
  const part = (
    start: number,
    end: number,
    back: number,
    drop: number,
    id: string,
    style: string,
  ): Block => {
    const width = b.width * (end - start)
    const offset = ((start + end) * 0.5 - 0.5) * b.width
    return {
      ...b,
      id,
      lot: b.id,
      style,
      width,
      x: b.x + (flip ? -offset : offset),
      d: b.d + back,
      depth: b.depth - back,
      height: b.height * (1 - drop / floors),
      bays: Math.max(2, Math.round(b.bays * (end - start))),
      lit: style === 'core' ? 0.08 : style === 'base' ? b.lit * 0.79 : b.lit,
    }
  }
  const inset = Math.min(b.depth * 0.21, 3 + r() * 3)
  const shift = 0.15 + r() * 0.13
  const shaft = (a: number, z: number, d: number) => part(a, z, d, 0, b.id, b.style)
  const base = (back: number, drop: number) =>
    part(0, 1, back, Math.min(drop, floors - 2), b.id + '-base' + back, 'base')
  const cut = Math.max(2, Math.round(floors * (0.16 + 0.17 * r())))
  switch (profile) {
    case 'terrace':
      return [
        shaft(0.16, 0.89, inset * 1.6),
        part(0.07, 0.97, inset * 0.75, 1, b.id + '-step', 'base'),
        base(0, Math.max(2, cut - 1)),
      ]
    case 'plinth':
      return [shaft(0.04, 0.88, inset), base(0, Math.round(0.51 * floors))]
    case 'shoulder':
      return [shaft(0, 1 - shift, inset), part(1 - shift - 0.018, 1, 0, cut, b.id + '-side', 'bands')]
    case 'stairs':
      return [shaft(0, 1 - shift, inset), part(1 - shift - 0.02, 1, 0, 1, b.id + '-lift', 'core')]
    case 'notch':
      return [shaft(0, 1, inset), part(0.075, 0.075 + shift * 0.56, 0, 1, b.id + '-lift', 'core')]
  }
}

// Each frontage owns a sequence of openings and structural piers. Recessed
// galleries alternate their ends only at a floor boundary.
const modules: Record<Rhythm, number[]> = {
  grid: [1],
  strip: [1.18, 0.84, 1, 1, 0.98],
  paired: [1, 1],
  triplet: [0.85, 1.3, 0.85],
  gallery: [1.4, 0.9, 1.1, 0.6],
  punched: [1],
  piers: [0.93, 1.07, 1],
}
export function openings(rhythm: Rhythm, n: number, width: number, story: number) {
  const sizes = modules[rhythm]
  const count = rhythm === 'gallery' && story % 4 >= 2 && n > 5 ? n - 1 : n
  const joints = Array.from({ length: count }, (_, i) => sizes[i % sizes.length])
  const unit = width / joints.reduce((a, x) => a + x, 0)
  let left = 0
  return joints.map((size, i) => {
    const start = left,
      span = size * unit
    left += span

    const first = i % sizes.length === 0
    const pier = first
      ? rhythm === 'piers'
        ? 0.29
        : rhythm === 'paired'
          ? 0.22
          : rhythm === 'triplet'
            ? 0.2
            : 0
      : 0
    return { start, width: span, pier: span * pier, first }
  })
}

export const finishes: Record<Finish, [string, string, string]> = {
  limestone: ['#928474', '#f6e2b5', '#725c49'],
  precast: ['#797586', '#bcc3d2', '#504f60'],
  terracotta: ['#7e4239', '#bf755c', '#402d2b'],
  zinc: ['#475568', '#8dabc3', '#24323f'],
  porcelain: ['#acb4c5', '#d1deff', '#686e8c'],
  bronze: ['#493730', '#96816b', '#271e1f'],
  mirrored: ['#123949', '#68b6bb', '#071627'],
  smoke: ['#101924', '#3f5569', '#080e19'],
}
