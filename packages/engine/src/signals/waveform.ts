import { curve, type Curve } from '../curves/index.js'
import { time } from '../chrono/sampling.js'
export type FilterMemory = Readonly<{ input: number; output: number; at: number }>
/** Validate and hold a scalar value. */
function number(x: number) {
  if (!Number.isFinite(x)) throw RangeError('signal.nonFinite')
  return x
}
function phase(hz: number, t: number, p = 0) {
  return time.loop(number(hz * t + p), 1)
}
/** Sample a sine wave with frequency in hertz and phase in cycles. */
function sine(hz: number, t: number, p = 0) {
  return Math.sin(2 * Math.PI * phase(hz, t, p))
}
function advance(previous: FilterMemory, t: number, x: number) {
  number(x)
  number(previous.input)
  number(previous.output)
  const dt = number(t - previous.at)
  if (dt <= 0) throw RangeError('signal.clock')
  return dt
}
/** Use an exponential low-pass for timestamped scalar smoothing. */
function lowPass(prev: FilterMemory, t: number, x: number, tau: number) {
  const dt = advance(prev, t, x)
  if (!(tau > 0)) throw RangeError('signal.tau')
  return {
    input: x,
    at: t,
    output: number(prev.output + (x - prev.output) * -Math.expm1(-dt / number(tau))),
  }
}
/** Return a repeatable bipolar value for an integer seed and sample index. */
function noise(seed: number, i: number) {
  if (!Number.isSafeInteger(seed) || !Number.isSafeInteger(i)) throw RangeError('signal.seed')
  let x = Math.imul(i, 0x9e3779b1) ^ seed
  x = Math.imul(x ^ (x >>> 16), 0x21f0aaad)
  x = Math.imul(x ^ (x >>> 15), 0x735a2d97)
  return ((x ^ (x >>> 15)) >>> 0) / 2147483648 - 1
}
/** Sample waveforms in cycles and seconds. Filters return new state for explicit checkpointing. */
export const waveform = {
  /** Return the supplied finite scalar unchanged. */
  constant: number,
  /** Sample a sinusoid in seconds using hertz and a phase measured in cycles. */
  sine,
  /** Produce repeatable bipolar noise from an integer seed and index. */
  noise,
  /** Advance an exponential filter with a positive time constant and increasing timestamps. */
  lowPass,

  /** Approach a new sample with a positive half-life measured in seconds. */
  smooth: (prev: FilterMemory, t: number, x: number, halfLife: number) =>
    lowPass(prev, t, x, halfLife / Math.LN2),
  /** Sample a cosine wave with frequency in hertz and phase in cycles. */
  cosine: (hz: number, t: number, p = 0) => sine(hz, t, p + 0.25),
  /** Return a bipolar triangle starting at its negative peak. */
  triangle: (hz: number, t: number, p = 0) => 1 - 4 * Math.abs(phase(hz, t, p) - 0.5),
  /** Wrap a bipolar ramp at the start of each period. */
  sawtooth: (hz: number, t: number, p = 0) => 2 * phase(hz, t, p) - 1,
  /** Switch a unipolar gate using a duty fraction from zero to one. */
  pulse(hz: number, t: number, duty = 0.5, p = 0) {
    if (!(duty >= 0 && duty <= 1)) throw RangeError('signal.duty')
    return phase(hz, t, p) < duty ? 1 : 0
  },
  /** Advance an explicit phase in cycles by a time step in seconds. */
  oscillator: (previous: number, hz: number, dt: number) => {
    if (dt < 0) throw RangeError('signal.clock')
    return phase(hz, dt, previous)
  },
  /** Sample a keyed envelope with held endpoints. */
  envelope: (shape: Curve, t: number) => curve.sample(shape, t),
  /** Offset and wrap a normalized phase. */
  phaseShift: (p: number, shift: number) => time.loop(p + shift, 1),
  /** Divide elapsed cycles by a positive interval in seconds. */
  frequency: (cycles: number, seconds: number) => {
    if (!(number(seconds) > 0)) throw RangeError('signal.clock')
    return number(cycles / seconds)
  },
  /** Apply a finite linear amplitude gain. */
  amplitude: (x: number, gain: number) => number(x * gain),
  /** Apply amplitude modulation with the specified depth. */
  modulate: (carrier: number, control: number, depth: number) => number(carrier * (1 + control * depth)),
  /** Hold the value from the preceding sample of a uniform clock. */
  sampleHold: (shape: Curve, hz: number, t: number) => curve.sample(shape, time.quantize(t, hz)),
  /** Advance the high-pass recurrence from the previous input and output. */
  highPass(prev: FilterMemory, t: number, x: number, tau: number) {
    const dt = advance(prev, t, x)
    if (!(tau > 0)) throw RangeError('signal.tau')
    return {
      input: x,
      at: t,
      output: number(Math.exp(-dt / number(tau)) * (prev.output + x - prev.input)),
    }
  },
  /** Estimate change per second across two distinct ordered observations. */
  derivative: (prev: FilterMemory, t: number, x: number) => ({
    input: x,
    at: t,
    output: number((x - prev.input) / advance(prev, t, x)),
  }),
  /** Accumulate the signed trapezoidal area since the preceding observation. */
  integrate: (prev: FilterMemory, t: number, x: number) => ({
    input: x,
    at: t,
    output: number(prev.output + (advance(prev, t, x) * (x + prev.input)) / 2),
  }),
  /** Sample an envelope on an explicit increasing time grid. */
  resample: curve.resample,
}
