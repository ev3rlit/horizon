import { add, jet, mix, mul, type Location } from './sample-noise'

/** The data layout is width, height, coordinate scale and offset, repeat flag, then four UNORM8
 * texels per unsigned word. Both targets filter the same quantized samples and differentiate the
 * bilinear reconstruction, also when the point has been warped by upstream fields. */
export function sampleImageGrid(at: Location, params: readonly number[]) {
  const [width, height, sx, sy, ox, oy, repeat] = params
  const x = (at.p[0] * sx + ox) * width - 0.5,
    y = (at.p[1] * sy + oy) * height - 0.5
  const i = Math.floor(x),
    j = Math.floor(y),
    fx = x - i,
    fy = y - j
  const index = (p: number, size: number) =>
    repeat ? ((p % size) + size) % size : Math.min(size - 1, Math.max(0, p))
  const read = (u: number, v: number) => {
    const pixel = index(v, height) * width + index(u, width)
    return ((params[7 + (pixel >> 2)] >>> ((pixel & 3) * 8)) & 255) / 255
  }
  const a = read(i, j),
    b = read(i + 1, j),
    c = read(i, j + 1),
    d = read(i + 1, j + 1)
  return jet(
    mix(mix(a, b, fx), mix(c, d, fx), fy),
    add(
      mul(at.turn[0], mix(b - a, d - c, fy) * width * sx),
      mul(at.turn[1], mix(c - a, d - b, fx) * height * sy),
    ),
  )
}

/** Emit a bounded local table. Only numbers validated by the constructor enter this expression. */
export function printImageGrid(
  name: string,
  at: string,
  table: string,
  params: readonly number[],
  literal: (v: number) => string,
) {
  const [w, h, sx, sy, ox, oy, repeat] = params
  const dim = `vec2i(${w},${h})`,
    size = `vec2f(${literal(w)},${literal(h)})`
  const wrap = (id: string) =>
    repeat ? `((${id} % ${dim}) + ${dim}) % ${dim}` : `clamp(${id},vec2i(0),${dim}-vec2i(1))`
  const lines = [
    `var ${name}data = ${table};`,
    `let ${name}scale = vec2f(${literal(sx)},${literal(sy)});`,
    `let ${name}p = ((${at}.place.xy + vec2f(${at}.cell.xy) * ${at}.size.xy) * ${name}scale + vec2f(${literal(ox)},${literal(oy)})) * ${size} - vec2f(0.5);`,
    `let ${name}f = fract(${name}p);`,
    `let ${name}i = vec2i(floor(${name}p));`,
    `let ${name}lo = ${wrap(name + 'i')};`,
    `let ${name}hi = ${wrap('(' + name + 'i + vec2i(1))')};`,
  ]
  for (let n = 0; n < 4; n++) {
    const i = name + 'index' + n
    lines.push(
      `let ${i} = u32(${name}${n & 2 ? 'hi' : 'lo'}.y * ${w} + ${name}${n & 1 ? 'hi' : 'lo'}.x);`,
      `let ${name}s${n} = f32((${name}data[${i} / 4u] >> ((${i} % 4u) * 8u)) & 255u) / 255.0;`,
    )
  }
  const [a, b, c, d] = [0, 1, 2, 3].map((i) => name + 's' + i)
  lines.push(
    `let ${name}value = mix(mix(${a},${b},${name}f.x),mix(${c},${d},${name}f.x),${name}f.y);`,
    `let ${name}d = vec2f(mix(${b}-${a},${d}-${c},${name}f.y),mix(${c}-${a},${d}-${b},${name}f.x)) * ${size} * ${name}scale;`,
    `let ${name} = Field(${name}value,${at}.turn[0] * ${name}d.x + ${at}.turn[1] * ${name}d.y,0.0);`,
  )
  return lines
}
