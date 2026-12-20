// Produce actual declarations for the installed browser SDK and JSON Schema
// validator. The host supplies the package's examples and stdin transport.
export async function gaitInputs(examples, call) {
  const game = await call([
    'compose',
    'game',
    '-f',
    examples + 'stage.entity.yaml',
    '--with',
    examples + 'runner.entity.yaml',
  ])
  const output = (address) => call(['export', 'port', address, '--emit', 'signal', '--stdin'], game)
  const time = await output('Stage.elapsed')
  const speed = await output('Runner.speed')
  const walk = await call(
    ['connect', 'clip', '-f', examples + 'stride.clip.yaml', '--channel', 'clearance', '--signal', '-'],
    time,
  )
  const sprint = await call(
    ['connect', 'track', '-f', examples + 'sprint.track.yaml', '--signal', '-'],
    time,
  )
  const weight = await call(
    ['compose', 'port', '--stdin', '--with', examples + 'pace.steps.yaml'],
    speed,
  )
  return new Map([
    ['gait.time.json', JSON.stringify(time)],
    [
      'gait.speed.json',
      JSON.stringify({ ...speed, steps: [...speed.steps, { kind: 'convert', to: 'm/s' }] }),
    ],
    ['gait.walk.json', JSON.stringify(walk)],
    ['gait.sprint.json', JSON.stringify(sprint)],
    ['gait.weight.json', JSON.stringify(weight)],
  ])
}
