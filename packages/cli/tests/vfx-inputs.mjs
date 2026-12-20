// Rebuild the checked-in Spray parts using the same fragments in the
// published Worker and the independent JSON Schema consumer.
export function sprayInputs({ parts: [ripple, water] }) {
  const { motion, appearance } = water
  const files = new Map(
    Object.entries({
      'drop-speed.json': motion.speed,
      'drop-spread.json': motion.spread,
      'drop-gravity.json': motion.acceleration,
      'drop-radius.json': appearance.radius,
      'drop-opacity.json': appearance.opacity,
      'drop-motion.json': motion,
      'drop-paint.json': appearance,
      'drop-ring.json': { ...ripple, after: [], delays: [] },
    }).map(([name, part]) => [name, JSON.stringify(part)]),
  )
  const examples = [
    [
      'drop-spray',
      [
        'create',
        'vfx-motion',
        'spray',
        '--speed',
        'drop-speed.json',
        '--spread',
        'drop-spread.json',
        '--acceleration',
        'drop-gravity.json',
        '--count',
        '3',
      ],
      motion,
    ],
    ['drop-static', ['create', 'vfx-motion', 'stationary'], ripple.motion],
    [
      'drop-disc',
      [
        'create',
        'vfx-appearance',
        '--shape',
        'disc',
        '--color',
        '#ddeeff',
        '--radius',
        'drop-radius.json',
        '--opacity',
        'drop-opacity.json',
      ],
      appearance,
    ],
    [
      'drop-water',
      [
        'create',
        'vfx-layer',
        'water',
        '--motion',
        'drop-motion.json',
        '--appearance',
        'drop-paint.json',
      ],
      water,
    ],
    [
      'drop-wave',
      ['compose', 'vfx-layer', '-f', 'drop-ring.json', '--after', 'water', '--delay', '10ms'],
      ripple,
    ],
  ]
  return { files, examples }
}
