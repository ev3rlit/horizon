/** Decode an sRGB #RRGGBB tint to three linear colour channels. */
export function linearRGB(tint: string): readonly [number, number, number] {
  if (!/^#[\da-f]{6}$/i.test(tint)) throw new RangeError('Expected an sRGB #RRGGBB tint')
  const bits = parseInt(tint.slice(1), 16)
  const linear = (channel: number) => {
    const v = channel / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  return [linear(bits >> 16), linear((bits >> 8) & 255), linear(bits & 255)]
}
