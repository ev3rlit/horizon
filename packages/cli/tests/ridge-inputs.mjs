// Build the same two input documents for browser and JSON Schema checks.
export async function ridgeInputs(examples, call) {
  const source = examples + 'ridge.sensors.game.yaml'
  const result = new Map()
  for (const axis of ['x', 'z']) {
    const { value } = await call(['export', 'port', 'Probe.' + axis, '-f', source, '--emit', 'signal'])
    const signal = axis === 'z' ? { ...value, steps: [{ kind: 'convert', to: 'm' }] } : value
    result.set('ridge.' + axis + '.json', JSON.stringify(signal))
  }
  return result
}
