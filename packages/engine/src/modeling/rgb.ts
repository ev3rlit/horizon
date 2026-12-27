/** Decode an already validated sRGB #RRGGBB tint once per placement. */
export function linearRGB(tint: string): readonly [number, number, number] {
  const bits = parseInt(tint.slice(1), 16)
  const linear = (channel: number) => {
    const v = channel / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  return [linear(bits >> 16), linear((bits >> 8) & 255), linear(bits & 255)]
}
