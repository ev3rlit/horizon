import { halo, mark, local, oval, vessel, type Brush } from './etching'
import type { Point } from './chart'
import type { Hull, TowerKind } from './fleets'
const ink = '#071a2e',
  cream = '#fff2af',
  copper = '#c48244'
export function battery(c: Brush, p: Point, k: TowerKind, tier: number, t: number, boosted: boolean) {
  local(c, p, () => {
    if (boosted) {
      halo(c, { x: 0, y: -14 }, 52, '#55e8c77c')
      oval(c, 0, 1, 31, 12, '#56ffea33', '#79ffd0', 1.5)
    }
    mark(c, 'M-21 0L-17 -26L0 -32L17 -26L21 0L3 7Z', '#164457', ink, 3)
    mark(c, 'M-20 -1L-16 -25L-4 -19L-5 4Z', '#558782')
    mark(c, 'M-17 -19L0 -14L18 -19M-19 -4L0 1L19 -5', undefined, '#ddad64', 2)
    mark(c, 'M-4 1V-10L0 -13L5 -10V1Z', ink)
    if (tier) {
      mark(c, 'M-15 -12L-29 -21L-34 -2L-22 -6ZM15 -12L29 -21L34 -2L22 -6Z', '#c75233', ink, 2)
      mark(c, 'M-17 -12L-30 -4M17 -12L30 -4', undefined, cream, 2)
    }
    if (k === 'bolt') {
      mark(c, 'M-26 -31L-26 -20L0 -15L26 -20L26 -31Z', '#895844', ink, 3)
      oval(c, 0, -31, 25, 8, '#bf8850', ink, 2)
      mark(c, 'M-31 -49L9 -35L-3 -27L-38 -42Z', '#669c9a', ink, 3)
      mark(c, 'M-28 -50L-39 -42L-34 -37L-23 -46Z', '#b9d6a9', ink, 2)
      mark(c, 'M-19 -62Q-14 -38 -34 -24M-19 -62L14 -26L-34 -24', undefined, ink, 5)
      mark(c, 'M-19 -62Q-14 -38 -34 -24', undefined, '#e6a245', 4)
      mark(c, 'M-19 -62L14 -26L-34 -24', undefined, '#fff6cd', 1)
      mark(c, 'M-41 -52L-27 -53L-33 -49L5 -32L2 -29L-35 -45L-36 -39Z', cream, ink, 1.3)
      oval(c, 5, -32, 6, 6, copper, ink, 2)
    } else if (k === 'fire') {
      mark(c, 'M-26 -36Q-28 -17 0 -17Q26 -17 25 -36Z', '#a84b35', ink, 3)
      oval(c, 0, -36, 25, 8, '#fc9b4b', ink, 2.6)
      oval(c, 0, -36, 20, 5, '#512338')
      mark(
        c,
        'M-16 -33Q-22 -43 -11 -57Q-10 -48 -6 -46Q3 -55 -3 -70Q16 -61 12 -43L19 -51Q25 -31 0 -31Z',
        '#ff6734',
        ink,
        1.4,
      )
      local(
        c,
        { x: 0, y: -32 },
        () => {
          mark(c, 'M-10 -3L-6 -17L-2 -12L4 -25Q13 -10 7 -3Z', cream)
          halo(c, { x: 0, y: -9 }, 29, '#ffb342ba')
        },
        1 + 0.12 * Math.sin(5 * t),
      )
      mark(c, 'M-22 -29Q0 -21 22 -29', undefined, '#ffcd7a', 2)
    } else {
      mark(c, 'M-20 -37Q0 -12 20 -37L16 -24L0 -17L-15 -24Z', '#efa144', ink, 3)
      halo(c, { x: 0, y: -47 }, 52, '#3cfbd2ab')
      local(c, { x: 0, y: -48 + 2 * Math.sin(t * 3) }, () => {
        oval(c, 0, 0, 22, 22, '#073b49', ink, 5)
        oval(c, 0, 0, 21, 21, '#45b5a0', '#f4d783', 3)
        mark(c, 'M-16 0L0 -18L17 0L0 18Z', '#69ffe2', '#07526b', 2)
        mark(c, 'M0 -15L7 0L0 15L-6 0Z', cream)
        mark(c, 'M-28 -3H-20M20 -3H28M0 -28V-19', undefined, '#ffcf82', 4)
      })
    }
    if (tier) mark(c, 'M-8 -12L0 -19L8 -12L0 -4Z', '#ffdb77', ink, 2)
  })
}
function whale(c: Brush, t: number, broken: boolean) {
  const sweep = 3 * Math.sin(t * 2)
  local(c, { x: -35, y: sweep }, () =>
    mark(
      c,
      'M3 7Q-12 14 -27 12Q-34 -4 -52 -9Q-32 -16 -21 -8Q-21 -22 -8 -29Q-16 -7 8 -5Z',
      '#394971',
      ink,
      2,
    ),
  )
  mark(c, 'M-59 0Q-41 2 -27 -18Q-7 -47 31 -34Q61 -25 60 2Q60 21 30 25Q-12 30 -59 0Z', '#454876', ink, 4)
  mark(c, 'M-42 -1Q-9 15 24 12Q54 8 60 0Q60 24 26 26Q-19 27 -42 -1Z', '#b88686', ink, 2)
  mark(c, 'M56 8Q45 18 38 19M34 14L24 23M23 15L16 21M12 16L6 19', undefined, '#e1bfb2', 2)
  for (let n = -1; n < 3; n++)
    local(c, { x: 14 * n - 17, y: -13 }, () =>
      mark(
        c,
        'M-9 -6L2 -12L10 -5L4 10L-9 4Z',
        broken ? '#844963' : '#24304d',
        broken ? '#ff9c69' : '#8d8db2',
        1.4,
      ),
    )
  mark(c, 'M-8 0Q-32 9 -28 37Q-7 30 12 11Z', '#485d86', ink, 3)
  mark(c, 'M-5 5Q-26 14 -26 29', undefined, '#94a5b8', 2)
  halo(c, { x: 36, y: -8 }, 20, '#ff7457')
  oval(c, 36, -8, 6, 3, '#ffecaf')
  mark(c, 'M25 -17L44 -21L44 -14L34 -12Z', '#eeab57', ink, 2)
  if (!broken) {
    mark(c, 'M-14 -30L-22 -58L-5 -47L6 -66L18 -47L39 -59L31 -32Z', '#dda64d', ink, 3)
    mark(c, 'M-13 -35L-17 -48L-6 -42L5 -58L16 -41L31 -49L28 -37Z', '#904845')
    mark(c, 'M2 -41L8 -50L14 -41L8 -33Z', '#ffef98')
  } else {
    local(c, { x: 6, y: -46 }, () =>
      mark(
        c,
        'M-9 1L-24 -6L-29 -19L-16 -11L-11 -20L-6 -6ZM2 -5L14 -19L17 -9L31 -15L23 1L9 7Z',
        '#ffbb64',
        ink,
        2,
      ),
    )
  }
}
export function ship(
  c: Brush,
  p: Point,
  type: Hull,
  t: number,
  flip: boolean,
  burning: boolean,
  broken: boolean,
) {
  if (type === 'skiff') vessel(c, p, t, flip)
  local(c, { x: p.x, y: p.y + Math.sin(t * 3) * 1.4 }, () => {
    if (type !== 'skiff') {
      const size = type === 'whale' ? 60 : type === 'iron' ? 32 : 18
      oval(c, 0, 12, size, 6, '#08172e9c')
      mark(c, 'M-26 6L-10 9L23 6L11 13L-11 13Z', '#c2f8da')
    }
    if (type === 'whale') whale(c, t, broken)
    if (type === 'shoal') {
      mark(c, 'M-16 -4L-7 -1L13 -5L7 7L-9 8Z', '#6e2634', ink, 2)
      mark(c, 'M-7 -5L0 -22L10 -6Z', '#ff9961', ink, 2)
      mark(c, 'M-19 0L-7 11M18 0L6 9', undefined, '#ffd58d', 2)
    }
    if (type === 'kite') {
      mark(c, 'M-23 -16L-4 -12L15 -1L-5 2L-30 0L-18 -4Z', '#b04c81', ink, 2)
      mark(c, 'M-6 -4Q-21 -23 -18 -29L15 -13L25 -8L16 -4Z', '#f58488', ink, 2)
      mark(c, 'M-12 -6L26 -8L5 7L-15 5Z', '#5f2440', ink, 2)
      mark(c, 'M-38 -8H-27M-44 1H-32M-22 8H-16M-4 -2L8 -2', undefined, '#f7d6bc', 1.8)
    }
    if (type === 'iron') {
      mark(c, 'M-31 -9L22 -10L33 -2L14 9L-20 9Z', '#424164', ink, 3)
      mark(c, 'M-19 -10L-11 -25L7 -26L19 -11Z', '#777293', ink, 2.5)
      mark(c, 'M-14 -10L-8 -20H6L10 -11Z', '#2c304c')
      mark(c, 'M-20 -23L14 -23L11 -16L-14 -15Z', broken ? '#d38a68' : '#a3a6bc', ink, 2)
      mark(c, 'M-8 -11H8M19 -3H25', undefined, '#ff8d4d', 3)
      for (let i = -2; i <= 1; i++) oval(c, 9 * i, -1, 3.7, 4.8, '#a88459', ink, 1.5)
    }
    if (burning) {
      halo(c, { x: 0, y: -10 }, 21, '#ff7424ee')
      mark(c, 'M-5 3Q-14 -7 -6 -18L0 -11L5 -24Q15 -8 4 3Z', '#ff8035', '#ffe49b', 1.5)
    }
  })
}
