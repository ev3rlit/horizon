import { type Brush, cinnabar, ink, line, local, milk, shape, spot } from './brush'

// Long neck and two distinct hinged wings are legible down to a 44px cell.
export function crane(c: Brush, t: number) {
  const arc = Math.sin(t * 2.4)
  c.lineJoin = 'round'
  local(
    c,
    -3,
    -2,
    () => {
      shape(c, 'M0 8L-38 -44L-6 -35L15 -8L11 9Z', '#bbccc2', ink, 1.9)
      shape(c, 'M-36 -42L2 0L-8 -33Z', milk)
      shape(c, 'M-33 -39L-23 -23L-18 -24L-19 -19L-11 -19L-10 -16L-5 -16Z', '#213d3a')
      line(c, -31, -36, 2, 1, 0.7, '#658986')
    },
    1,
    0.08 * arc,
  )
  shape(c, 'M-14 12L-45 3L-31 0L-38 -7L5 1Z', '#587171', ink, 2)
  shape(c, 'M-13 9L-44 11L-9 5Z', milk, ink, 1.3)
  shape(c, 'M-2 12L-30 25L-15 22L-3 26L8 10Z', '#9cb7ae', ink, 1.6)
  shape(c, 'M-25 1L-12 -8L16 -4L20 7L4 19L-12 14Z', milk, ink, 2.4)
  shape(c, 'M-25 1L9 4L3 18L-13 13Z', '#b3cbc0')
  shape(c, 'M6 4L17 -39L30 -33L22 -23L17 6L5 17Z', milk, ink, 2.4)
  shape(c, 'M9 3L17 -35L17 -12L12 5Z', '#254441')
  shape(c, 'M18 -36L29 -33L19 -25Z', ink)
  shape(c, 'M24 -33L48 -27L24 -28Z', '#cc6e2f', ink, 1.45)
  shape(c, 'M16 -34L18 -40L25 -41L31 -36L28 -33L22 -35Z', cinnabar, ink, 1.2)
  spot(c, 23, -32, 1.3, 1.3, '#f5d281')
  local(
    c,
    -5,
    5,
    () => {
      shape(c, 'M12 -1L-8 19L-47 34L-28 8L-17 -3Z', milk, ink, 2)
      shape(c, 'M12 -1L-43 30L-26 9Z', '#d2ded0')
      shape(c, 'M-46 33L-31 14L-26 14L-28 20L-20 19L-19 23Z', '#234541')
      line(c, -25, 13, 6, 2, 1, '#819b8e')
      shape(c, 'M-16 -3L4 -2L-8 4Z', '#e0c79c')
    },
    1,
    -0.12 * arc,
  )
  shape(c, 'M4 5L10 1L15 3L11 8Z', cinnabar)
  shape(c, 'M8 6Q18 14 26 5Q34 -2 45 8Q36 5 29 10Q18 20 8 6Z', cinnabar)
}
function wing(c: Brush) {
  shape(
    c,
    'M0 11L-7 -13L13 -26L43 -39L35 -17L43 -20L31 -4L39 -6L26 7L31 10L5 19Z',
    '#192c35',
    '#121d23',
    2.1,
  )
  shape(c, 'M-4 -12L12 -25L40 -36L28 -15L5 3Z', '#47535c')
  shape(c, 'M1 -7L32 -31L19 -13Z', '#677177')
  shape(c, 'M3 4L39 -18L18 2Z', '#344853')
  shape(c, 'M9 9L34 -4L18 10Z', '#774140')
  line(c, 9, -4, 28, -19, 1, '#c09f65')
}
export function crow(c: Brush, t: number) {
  const flap = 0.11 * Math.cos(t * 2.8)
  c.lineJoin = 'round'
  c.save()
  c.scale(-0.8, 0.87)
  local(c, -7, -4, () => wing(c), 1, -0.42 + flap)
  c.restore()
  shape(c, 'M-17 6L6 1L39 16L30 20L37 27L26 25L21 31L-1 23L-13 15Z', '#1f3039', '#131c23', 2.2)
  shape(c, 'M-8 7L33 24L14 24Z', '#4c5061')
  shape(c, 'M-23 -21L-13 -24L5 -11L15 1L2 16L-17 11L-25 0L-35 -5L-30 -18Z', '#12232b', '#121d23', 2.4)
  shape(c, 'M-29 -18L-14 -24L-5 -17L-23 -15Z', '#55616a')
  shape(c, 'M-28 -15L-47 -8L-49 -1L-38 -5L-26 -4Z', '#c88546', '#121d23', 2)
  shape(c, 'M-29 -14L-20 -9L-13 -16L-15 -7L-22 -4Z', '#d95135')
  spot(c, -21, -9, 2.2, 1.8, '#ffe8a0')
  shape(c, 'M-24 1L-9 9L10 -4L4 9L-6 14L-18 11Z', '#983c32')
  line(c, -17, 4, -8, 11, 1.5, '#e7ac55')
  local(c, 0, -1, () => wing(c), 1, flap)
  spot(c, 7, -6, 4.5, 4.5, '#b94330')
  spot(c, 7, -6, 2, 2, '#f1d48b')
  shape(c, 'M-18 14L-24 20L-12 18L-14 16ZM-2 16L-5 22L4 20Z', '#8d542b')
}
