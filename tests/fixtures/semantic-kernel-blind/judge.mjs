import assert from 'node:assert/strict'
import { compileGame, cue, seconds, ref } from 'everlight-engine/composition'
import { makeGazette } from './submit.mjs'

const cases = [
  ['silence', 2, 3, []],
  ['same-second', 1, 1, [[0,5],[1000,5],[2000,-5],[3000,5]]],
  ['threshold', 2, 3, [[0,2],[0,1],[1000,-5],[1500,5],[1999,2],[2000,1]]],
  ['falling-opposition', 1.5, 4, [[500,-3],[501,4],[700,1],[2000,-4],[2100,5]]],
  ['overlap', 3, 5, [[1,5],[2,5],[999,0],[1000,4],[1001,-3],[2500,-5],[3001,5],[3001,-2],[3002,3]]],
  ['negative-only', 2.5, 1, [[0,-5],[500,-4],[500,0],[1500,2],[1500,-3]]],
  ['repeat', 2.5, 2, [[500,2],[1500,1],[1999,3],[3000,5],[3500,-5],[3999,3]]],
]
const fields = [ref('Jury','margin'),ref('Press','editions'),ref('Press','copies')]
const roundtrip = x => JSON.parse(JSON.stringify(x))
let checks = 0
for (const [label, lifetime, threshold, votes] of cases) {
  const source = makeGazette(Object.freeze({lifetime, threshold}))
  const original = compileGame(source)
  const restored = compileGame(roundtrip(source))
  const ttl = lifetime * 1000
  const stop = 8000
  const ticks = Array.from({length:stop / 1000}, (_,i) => (i+1)*1000)
  const times = [...new Set([0,...ticks,...votes.flatMap(([ms]) => [ms,ms+ttl])].flatMap(ms => [ms-1,ms,ms+1]))]
    .filter(ms => ms >= 0 && ms <= stop).sort((a,b) => a-b)
  const sum = (now, list) => list.reduce((s,[t,w]) => s + (t <= now && now < t+ttl ? w : 0), 0)
  const publications = ticks.flatMap(ms => {
    const margin = sum(ms, votes.filter(([t]) => t < ms))
    return margin >= threshold ? [[ms/1000,'Press','edition',100+3*margin]] : []
  })
  const inputs = votes.map(([ms,w]) => cue(seconds(ms/1000),'vote',w,'Jury'))
  for (const mode of ['live','replay','jump']) {
    const outputs = []
    const run = (mode === 'live' ? original : restored).create({
      seed: 17,
      ...(mode !== 'live' && {inputs:roundtrip(inputs)}),
      onEmit: ({time,entity,name,value}) => outputs.push([time,entity,name,value])
    })
    const sent = []
    function inspect(ms, list) {
      const context = [label,mode,ms,list.length].join('/')
      const expected = publications.filter(([t]) => t <= ms/1000)
      assert.deepEqual(fields.map(field => run.read(field)), [sum(ms,list), expected.length, expected.at(-1)?.[3] ?? 0], context + ' state')
      assert.deepEqual(outputs, expected, context + ' output')
      checks++
    }
    for (const ms of mode === 'jump' ? [stop] : times) {
      run.advanceTo(ms/1000)
      if (mode !== 'live') {
        inspect(ms,votes)
        continue
      }
      inspect(ms,sent)
      for (const vote of votes.filter(([t]) => t === ms)) {
        run.send('vote', vote[1], 'Jury')
        sent.push(vote)
        inspect(ms,sent)
      }
    }
  }
}
console.log(JSON.stringify({ok:true, cases:cases.length, modes:3, checks}))
