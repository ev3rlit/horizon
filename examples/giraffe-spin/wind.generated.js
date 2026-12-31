// Generated from wind.ts by build.mjs.
// prettier-ignore
export const sway = (x, z, t) => (0.126 * Math.sin((((t * 1.46) + (x * 0.68)) + (z * 1.32))))
// prettier-ignore
export const flutter = (t, phase, span) => (0.061 * Math.sin((((t * 3.3) + phase) + (span * 4.0))))
// prettier-ignore
export const gust = (x, z, t, phase) => ((0.2 * Math.sin((((x * 0.94) + (z * 1.87)) + (t * 1.91)))) + (0.085 * Math.sin((((z * 5.9) + (t * 3.3)) + phase))))
export const windGLSL = `
float sway(float x, float z, float t) { return (0.126 * sin((((t * 1.46) + (x * 0.68)) + (z * 1.32)))); }
float flutter(float t, float phase, float span) { return (0.061 * sin((((t * 3.3) + phase) + (span * 4.0)))); }
float gust(float x, float z, float t, float phase) { return ((0.2 * sin((((x * 0.94) + (z * 1.87)) + (t * 1.91)))) + (0.085 * sin((((z * 5.9) + (t * 3.3)) + phase)))); }
`
