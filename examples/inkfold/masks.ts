import { type Brush, ink, milk, local, line, shape, spot, cinnabar } from './brush'
import { crow } from './birds'
import type { Mask } from './journey'

const brass = '#e6b468',
  soot = '#302839'
function fox(c: Brush, t: number) {
  c.lineJoin = 'round'
  local(
    c,
    16,
    12,
    () => {
      shape(
        c,
        'M-13 9Q13 8 11 -6Q7 -30 27 -31L38 -39L34 -19L38 -14L26 -9Q42 5 28 14Q10 23 -13 9Z',
        '#c6462d',
        ink,
        2,
      )
      shape(c, 'M15 -10L24 -23L36 -36L33 -19L37 -14L26 -9L27 -19Z', '#f9dfae')
      shape(c, 'M13 -8L24 -16L25 1L6 15Z', '#983223')
    },
    1,
    Math.sin(t * 2.5) * 0.11,
  )
  shape(c, 'M-25 20L-22 -4L1 -18L23 -2L24 18L13 31L-9 31Z', '#a82921', ink, 2)
  shape(c, 'M-17 12L11 -8L8 9L-3 27Z', '#ea7334')
  shape(c, 'M-19 17L-13 23L-12 34L-29 34Z M4 24L13 19L21 34L4 34Z', '#3b2631', ink, 1.5)
  local(
    c,
    -12,
    -7,
    () => {
      shape(
        c,
        'M-26 -25L-31 -38L-5 -25L6 -24L31 -38L27 -11L32 0L17 6L6 23L-6 24L-17 10L-34 2L-23 -6Z',
        '#d54a2c',
        ink,
        2.4,
      )
      for (const side of [1, -1]) {
        c.save()
        c.scale(side, 1)
        shape(c, 'M3 -14L14 -21L26 -31L21 -8L25 -4L15 0L5 13Z', '#f9e5b7')
        shape(c, 'M4 -4L24 -10L13 -2L6 -1Z', '#42202a')
        shape(c, 'M11 -5L16 -7L14 -4Z', brass)
        shape(c, 'M7 6L18 1L12 7Z', '#b62b21')
        c.restore()
      }
      shape(c, 'M-6 1L0 -12L6 1L11 10L4 19H-5L-9 12Z', '#fff0cf')
      shape(c, 'M-5 10H5L0 15Z', ink)
      shape(c, 'M-4 -17L0 -23L4 -17L0 -12Z', brass)
    },
    1,
    0.04 * Math.sin(3 * t),
  )
  spot(c, -6, 20, 5, 5, brass)
  line(c, -9, 20, -4, 20, 1.5, ink)
}
function carapace(c: Brush, t: number) {
  c.lineJoin = 'round'
  shape(c, 'M-26 -3L-17 -22L7 -27L26 -16L37 0L31 21L9 31L-13 26L-29 17Z', '#174845', ink, 2.5)
  shape(c, 'M-32 0L-44 6L-40 16L-30 19L-22 10L-22 2Z', '#335842', ink, 2.2)
  shape(
    c,
    'M-19 11L-13 26L-28 33L-35 27L-29 18ZM12 19L26 9L35 17L43 30L26 31ZM21 -9L35 -26L43 -18L34 0Z',
    '#2a4745',
    ink,
    2,
  )
  shape(c, 'M-28 -10L-13 -27L12 -31L31 -13L30 11L12 26L-12 20L-24 8Z', '#326757', ink, 2)
  shape(c, 'M-23 -9L-10 -23L11 -28L26 -12L28 9L11 21L-10 17L-21 7Z', '#154948', brass, 1.2)
  shape(c, 'M-21 6L-11 -4L-11 -22M-10 17L0 6L12 21M13 -28L7 -7L28 9M26 -12L7 -7', '#0000', brass, 1.4)
  spot(c, -36, 8, 2, 1.7, '#fae7a2')
  local(c, 3, -11 + Math.sin(2 * t), () => {
    shape(c, 'M-11 -18L10 -18L15 -10L13 4L7 11H-10L-15 0L-15 -8Z', '#bd4623', ink, 1.7)
    shape(c, 'M-7 -16L6 -16L9 3L4 9L-4 9L-9 3Z', '#f9ac46')
    shape(c, 'M-2 -12L3 -9L6 0L0 8L-5 3Z', '#fff3a9')
    shape(c, 'M-10 -20L0 -27L10 -20L19 -19L16 -16H-17L-19 -19Z M-9 9H9V13H-9Z', ink)
    line(c, -10, -20, 10, -20, 1.5, brass)
  })
}
function hart(c: Brush, t: number) {
  c.lineJoin = 'round'
  const bob = 1.3 * Math.sin(t * 2.2)
  spot(c, 0, -13, 31, 31, '#c8792b47')
  spot(c, 0, -13, 27, 27, '#cf4526')
  spot(c, 5, -15, 22, 22, '#491e2c')
  shape(c, 'M-31 33L-23 9L-35 -9L-6 -4L6 -4L34 -11L24 14L32 33L12 27L-4 36L-11 26Z', soot, ink, 2)
  local(c, 0, bob, () => {
    for (const side of [-1, 1]) {
      c.save()
      c.scale(side, 1)
      shape(
        c,
        'M9 -8L13 -19L26 -27L23 -41L29 -33L36 -43L34 -31L46 -37L39 -25L47 -19L29 -22L20 -15L35 -13L11 0Z',
        '#754131',
        ink,
        2,
      )
      shape(
        c,
        'M13 -9L17 -19L28 -26L25 -37L30 -31L35 -40L32 -27L44 -35L36 -24L43 -20L29 -23Z',
        '#f1c46f',
      )
      shape(c, 'M22 -20L17 -30L10 -35L19 -33L16 -43L22 -36L22 -31L30 -36L23 -27L27 -25Z', brass, soot, 1)
      shape(c, 'M7 -1L24 -9L40 -6L26 5L13 6Z', '#48293a', ink, 2)
      shape(c, 'M16 1L34 -5L24 2Z', '#cc6237')
      shape(c, 'M8 12L31 14L26 18L33 26L18 20L15 31L6 25Z', '#c84a2b', ink, 1.8)
      c.restore()
    }
    shape(c, 'M-21 -8L-11 -15L0 -12L14 -15L23 -8L19 7L12 10L7 28L-7 28L-12 12L-20 6Z', soot, ink, 2.6)
    shape(c, 'M-16 -12L0 -4L17 -13L7 5L3 26H-5L-7 4Z', '#4d4151')
    shape(c, 'M-8 -11L0 -18L8 -10L0 -3Z', brass)
    shape(c, 'M-3 -11L0 -15L4 -10L0 -7Z', cinnabar)
    shape(c, 'M-17 -2L-6 2L-9 6L-14 4ZM17 -2L6 2L9 6L14 4Z', '#ffe9a1')
    shape(c, 'M-7 19L0 21L7 19L3 25H-3Z', ink)
    line(c, 0, 10, 0, 16, 1, milk)
    spot(c, 0, 31, 3, 4, brass)
  })
}
export const spirits: Record<Mask, (c: Brush, t: number) => void> = { crow, fox, carapace, hart }
