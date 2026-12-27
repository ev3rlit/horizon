type SoundFrame = {
  time: number
  walking: boolean
  speed: number
  phase: number
  wet: boolean
  muted: boolean
  paused: boolean
  vehicle?: {
    distance: number
    speed: number
    power: number
    seat: number
    bank: number
    wet: boolean
    boost: boolean
  }
}

const unit = (x: number) => Math.max(0, Math.min(1, x))

// A fixed noise field supplies both continuous air and short, offset grains.
function field(context: AudioContext) {
  const noise = context.createBuffer(2, 4 * 32000, 32000)
  let seed = 1793
  for (let ch = 0; ch < 2; ch++) {
    const samples = noise.getChannelData(ch)
    for (let i = 0; i < samples.length; i++) {
      seed ^= seed << 13
      seed ^= seed >>> 17
      seed ^= seed << 5
      samples[i] = seed / 2147483648
    }
  }
  return noise
}

function soundscape(context: AudioContext) {
  const noise = field(context)
  const master = context.createGain()
  master.gain.value = 0
  master.connect(context.destination)

  function layer(hz: number, q: number, output: AudioNode) {
    const source = context.createBufferSource()
    source.buffer = noise
    const filter = context.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = hz
    filter.Q.value = q
    const gain = context.createGain()
    gain.gain.value = 0
    source.connect(filter).connect(gain).connect(output)
    return { source, frequency: filter.frequency, amount: gain.gain }
  }

  const wind = layer(215, 0.83, master)
  const hiss = layer(1220, 1.05, master)
  const thrust = layer(112, 2.3, master)
  const wash = context.createStereoPanner()
  wash.connect(master)
  const turbine = layer(315, 5.5, wash)
  const spray = layer(1780, 0.88, wash)
  for (const voice of [wind, hiss, thrust, turbine, spray]) {
    voice.source.loop = true
    // Offset the two side bands so a turn doesn't simply double the centred wind.
    voice.source.start(0, voice === spray ? 2.16 : voice === turbine ? 1.41 : 0)
  }

  function transient(now: number, output: AudioNode, weight = 1) {
    const offset = (now * 1.37) % 3.1
    return (
      hz: number,
      q: number,
      level: number,
      delay: number,
      rise: number,
      fall: number,
      endHz = hz,
    ) => {
      const { source, amount, frequency } = layer(hz, q, output)
      const start = now + delay
      frequency.setValueAtTime(hz, start)
      frequency.exponentialRampToValueAtTime(endHz, start + rise + fall * 0.54)
      amount.setValueAtTime(0, start)
      amount.linearRampToValueAtTime(level * weight, start + rise)
      amount.exponentialRampToValueAtTime(0.00001, start + rise + fall)
      source.start(start, offset + delay, rise + fall)
    }
  }

  function contact({ speed, wet, phase }: SoundFrame, now: number) {
    const panner = context.createStereoPanner()
    panner.pan.value = Math.cos(phase) * 0.13
    panner.connect(master)
    const grain = transient(now, panner, 0.64 + 0.36 * unit(speed / 5))
    const offset = (now * 1.37) % 3.4
    // Heel weight, then either a short gravel scuff or a softer fan of water.
    grain(145 + 13 * offset, 1.1, 0.98, 0, 0.009, 0.31)
    if (wet) {
      grain(720, 0.72, 0.23, 0.006, 0.029, 0.45)
      grain(1950, 1.45, 0.083, 0.043, 0.052, 0.32)
      for (let i = 0; i < 4; i++) {
        const drop = Math.sin(offset * 31 + i * 3.7)
        grain(1940 + 970 * drop, 13, 0.2, 0.07 + i * 0.038 + drop * 0.016, 0.002, 0.072)
      }
    } else {
      grain(680, 0.85, 0.125, 0.008, 0.014, 0.22)
      grain(2480 + offset * 240, 1.21, 0.061, 0.046, 0.03, 0.29)
    }
  }

  let audible = false
  let previousFoot = 0
  let nextGust = 0
  let previous: { time: number; seated: boolean; boost: boolean; speed: number } | undefined
  let acceleration = 0
  return (frame: SoundFrame) => {
    const now = context.currentTime
    const active = !frame.paused && !frame.muted
    if (active !== audible) {
      master.gain.setTargetAtTime(active ? 1 : 0, now, 0.006)
      audible = active
      nextGust = 0
    }
    // Contact at 0 and π, shared with the animated boots. A wrapped cycle is valid.
    const bike = frame.walking ? frame.vehicle : undefined
    const seated = (bike?.seat ?? 0) > 0.06
    const foot = frame.walking && !seated ? Math.sign(Math.sin(frame.phase + 1e-6)) : 0
    if (active && previousFoot && foot && foot !== previousFoot && frame.speed > 0.2) contact(frame, now)
    previousFoot = active ? foot : 0

    // Ignore discontinuous time (seek, pause or restart) rather than replaying switch noises.
    if (!active || !bike) previous = undefined
    if (!active || now < nextGust) return
    nextGust = now + 0.04
    const t = frame.time
    const gust = 0.55 + 0.22 * Math.sin(t * 0.47) + 0.14 * Math.sin(t * 1.03 + 2)
    const air = unit((t - 114) / 6) * gust
    const ride = unit((t - 40) / 0.55) * unit((55 - t) / 1.35)
    const rush = ride * (0.65 + 0.22 * Math.sin(1.7 * t) + 0.13 * Math.sin(4.3 * t))
    const boost = seated && !!bike?.boost
    if (bike && previous && t > previous.time && t - previous.time < 0.25) {
      const dt = t - previous.time
      const slope = (bike.speed - previous.speed) / dt
      acceleration += (slope - acceleration) * (1 - Math.exp(-dt * 8))
      if (previous.seated !== seated) {
        const jet = transient(now, master)
        if (seated) {
          jet(540, 2, 0.17, 0, 0.004, 0.14)
          jet(94, 4, 0.64, 0.035, 0.23, 0.57, 425)
        } else {
          jet(210, 1.5, 0.81, 0, 0.015, 0.39, 70)
          jet(1350, 1, 0.078, 0.035, 0.048, 0.38, 460)
        }
      } else if (boost && !previous.boost) {
        transient(now, wash)(230, 1.3, 0.33, 0, 0.065, 0.59, 940)
      }
    } else acceleration = 0
    previous = bike ? { time: t, seated, boost, speed: bike.speed } : undefined

    // The parked impeller is audible across a few metres. Once aboard, thrust
    // responds to load while airflow follows speed even after the throttle closes.
    const near = bike ? unit(1 - bike.distance / 19) ** 2 : 0
    const speed = unit((bike?.speed ?? 0) / 46)
    const bank = Math.tanh((bike?.bank ?? 0) * 2.6)
    const braking = unit(-acceleration / 16)
    const load = (bike?.power ?? 0) * 0.4 + unit(acceleration / 12) * 0.32 + (boost ? 0.28 : 0)
    const spin = (bike?.seat ?? 0) * 0.22 + speed * 0.46 + load * 0.32
    const flutter = 0.9 + 0.06 * Math.sin(12 * t) + 0.04 * Math.sin(23 * t)
    const slip = speed * near * (0.76 + gust * 0.24 + Math.abs(bank) * 0.21)
    const turbineHz = 240 + spin * 470 + 21 * Math.sin(t * 2.4) + 43 * Math.abs(bank)
    wind.frequency.setTargetAtTime(155 + 135 * gust + 210 * rush + 275 * slip, now, 0.18)
    wind.amount.setTargetAtTime(0.18 * air + 0.12 * rush + 0.16 * slip, now, 0.09)
    hiss.amount.setTargetAtTime(0.027 * air + 0.042 * rush + 0.082 * slip, now, 0.08)
    const motorHz = bike ? 77 + 88 * spin + 11 * flutter : 86 + 52 * rush + 26 * unit((t - 45) / 7)
    const motor = near * flutter * (0.17 + 0.36 * spin + 0.23 * load)
    thrust.frequency.setTargetAtTime(motorHz, now, 0.07)
    thrust.amount.setTargetAtTime(0.39 * ride + 0.12 * rush + motor, now, 0.06)
    wash.pan.setTargetAtTime(bank * 0.43, now, 0.11)
    turbine.frequency.setTargetAtTime(turbineHz, now, 0.14)
    turbine.amount.setTargetAtTime(near * flutter * (0.038 + 0.13 * spin + 0.091 * braking), now, 0.09)
    spray.frequency.setTargetAtTime(1350 + 960 * speed, now, 0.12)
    spray.amount.setTargetAtTime(bike?.wet ? slip * (0.11 + 0.067 * flutter) : 0, now, 0.075)
  }
}

/** Unlock from a gesture. The independent effects bus can fail without silencing the score. */
export function createFoley() {
  let context: AudioContext | undefined
  let mix: ReturnType<typeof soundscape> | undefined
  function dispose() {
    mix = undefined
    void context?.close().catch(() => {})
    context = undefined
  }
  return {
    unlock() {
      try {
        if (!context) {
          context = new AudioContext()
          mix = soundscape(context)
        }
        if (context.state !== 'running') void context.resume().catch(() => {})
      } catch {
        dispose()
      }
    },
    update(frame: SoundFrame) {
      if (context?.state === 'running') mix?.(frame)
    },
    dispose,
  }
}
