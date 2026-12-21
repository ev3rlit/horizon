// Run from the root of the reconstructed, freshly built engine.
// The inspector paths are relative to this independent script.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
const load = (name) => import(resolve('dist/core', name, 'index.js'))
const require = createRequire(resolve('package.json'))
const { z } = require('zod')
const yaml = require('yaml')
const c = await load('composition')
const u = await load('units')
const s = await load('signals')
const f = await load('field')
const data = {}
function rejected(result, code) {
  assert.equal(result.ok, false, code)
  const { error } = result
  assert.equal(error.code, code)
  return { code, kind:error.kind, phase:error.phase, path:error.path, committed:error.context.committed, cause:error.cause?.code }
}
function forms(source) {
  return [source, JSON.parse(JSON.stringify(source)), yaml.parse(yaml.stringify(source))]
}
{
  const op = (factor) => c.primitive({ id:'sensor.scale', version:1, parameters:['x'], options:z.null(), bind:() => x => x * factor })
  const declared = op(2)
  const make = expr => c.game(c.entity('Meter', c.derive('value', expr)))
  const expr = declared(null, 3)
  const input = make(expr)
  const evaluate = (impl, doc) => {
    const plan = c.compileGame(doc, {algebra:c.algebra(impl)})
    const run = plan.create({seed:17})
    const result = run.read(c.ref('Meter','value'))
    run.dispose()
    return result
  }
  const outputs = forms(input).map(doc=>evaluate(declared, doc))
  const otherHost = evaluate(op(3), input)
  assert.deepEqual(outputs,[6,6,6])
  assert.equal(otherHost,9)
  const missing = rejected(c.compileGameResult(input),'operation.missing')
  const version = rejected(c.compileGameResult(make({...expr,version:2}),{algebra:c.algebra(declared)}),'operation.version')
  const invariant = op(Infinity)
  const fault = c.compileGame(c.game(c.entity('Meter', c.component('value',0), c.when(c.event('read'), c.set('value',expr)))), {algebra:c.algebra(invariant)}).create()
  const violation = rejected(fault.trySend('read'),'operation.contract')
  assert.equal(violation.kind,'invariant')
  assert.equal(fault.read(c.ref('Meter','value')),0)
  fault.dispose()
  data.algebra = {expr,outputs,otherHost,missing,version,violation}
}
{
  const run = c.compileGame(c.game(c.entity('Owner',c.component('quota',1)),c.entity('S'))).create()
  const link = c.connect('Owner',c.relation('holds','S'))
  const accepted = run.edit(link)
  assert.ok(accepted.ok)
  const snap = run.snapshot()
  const duplicate = rejected(run.edit(link),'ecs.duplicate')
  assert.equal(duplicate.committed,false)
  assert.deepEqual(run.snapshot(),snap)
  const badRef = rejected(c.compileGameResult(c.game(c.entity('A',c.derive('count',c.ref('unknown'))))),'composition.invalid')
  const entities = Array.from({length:8193}, (_,i) => c.entity('Station'+i))
  const boundary = [8192,8193].map(count=>c.gameSchema.safeParse({version:1,entities:entities.slice(0,count),systems:[]}).success)
  assert.deepEqual(boundary,[true,false])
  data.eml = {accepted:accepted.value,duplicate,rollback:true,badRef,schemaAccepts8192And8193:boundary}
  run.dispose()
}
{
  const input = s.signal(c.ref('Mic','level'),u.normalized(),'audio')
  const phys = s.cadence('physics',c.frequency(4))
  const target = s.inlet(c.ref('Drop','gravity'),u.accelerationRange(2,20),phys)
  const src = s.signals('Link',c.game(c.entity('Mic',c.component('level',.5)),c.entity('Drop',c.component('gravity',2))),
    s.bind(target,s.remap(s.atTick(phys,input),u.normalized(),u.accelerationRange(2,20))))
  const built = s.compileSignals(src)
  const runs = forms(src).map(doc => {
    const run = s.compileSignals(doc).game.create({seed:17})
    run.advanceTo(.5)
    const result = run.read(target.ref)
    run.dispose()
    return result
  })
  assert.deepEqual(runs,[11,11,11])
  const transformed = built.sourcePath(['entities',0,'rules',0,'effects',1,'value','args',0])
  assert.deepEqual(transformed,['bindings',0,'target'])
  const missing = [
    [n => n.steps.shift(),'signal.clock'],
    [n => {n.steps[1].from.unit='m'},'unit.mismatch'],
    [n => {n.source.space='up'},'signal.space'],
  ].map(([mutate,code])=>{
    const bad=structuredClone(src)
    mutate(bad.bindings[0].signal)
    return rejected(s.compileSignalsResult(bad),code)
  })
  data.signal = {runs,link:built.links[0],generatedSetOperandOrigin:transformed,missing}
}
{
  const ridge = f.space('Ridge','m')
  const field = f.scalarField(f.lattice(ridge,f.axis(-10,10,3),f.axis(0,4,2)), 'degC',[-10,-5,0,-2,3,8])
  const at = c.sampleAt(field,c.coordinates(ridge,c.ref('x'),2))
  const expedition = (expr) => c.game(c.entity('Probe',c.component('x',5),c.derive('air',expr),c.when(c.event('move'),c.set('x',c.payload()))))
  const run = c.compileGame(expedition(at)).create({seed:17})
  const before = run.read(c.ref('Probe','air'))
  assert.equal(before,(-5+0+3+8)/4)
  const snap = run.snapshot()
  const outside = rejected(run.trySend('move',11),'field.outside')
  assert.deepEqual(run.snapshot(),snap)
  const frame = rejected(c.compileGameResult(expedition({...at,options:{...at.options,space:f.space('Ship','m')}})),'field.space')
  data.field = {before,frame,outside,rollback:true}
  run.dispose()
}
{
  const outputs=[]
  const run = c.compileGame(c.game(c.entity('A',c.component('n',1),
    c.when(c.event('in'),c.sequence(c.increment('n',1),c.emit('m'),c.set('n',c.divide(3,c.payload())))),
    c.when(c.event('race'),c.parallel(c.reject('first'),c.reject('second'),c.increment('n',2)))))).create({seed:17,onEmit:o=>outputs.push(o.name)})
  const parallel = run.trySend('race')
  const denied = rejected(parallel,'parallel.failed')
  const branches = c.parallelReport(parallel.error).branches.map(b=>b.error?.code??b.status)
  assert.deepEqual(branches,['first','second','ready'])
  const values = [run.read(c.ref('A','n'))]
  const divide = rejected(run.trySend('in',0),'math.divideByZero')
  values.push(run.read(c.ref('A','n')))
  run.subscribe(c.ref('A','n'),()=>{throw new Error('receiver')})
  const delivery = rejected(run.trySend('in',1),'delivery.failed')
  values.push(run.read(c.ref('A','n')))
  assert.deepEqual(values,[1,2,3])
  assert.deepEqual(outputs,['m','m'])
  assert.deepEqual([denied.committed,divide.committed,delivery.committed],[false,true,true])
  data.effects = {denied,branches,divide,delivery,values,outputs}
  run.dispose()
}
{
  const read = name => JSON.parse(readFileSync(new URL(name,import.meta.url),'utf8'))
  const trace = read('expedition.log')
  const cli = read('cli-inspect.json').value
  const summary = read('cli-explain.json').value
  assert.equal(trace.ok,true)
  assert.deepEqual(trace.changes,cli.changes)
  assert.deepEqual(trace.outputs,cli.outputs)
  assert.deepEqual(trace.effects,cli.effects)
  assert.deepEqual(trace.outputs.map(({time,name,value})=>[time,name,value]),[[5.5,'cold',3.2]])
  const changes = trace.changes.filter(item=>item.time===5.5)
  assert.deepEqual(changes.map(({target,before,after})=>[target,before,after]),[
    ['Scout.insulation',20,0],['Scout.warmth',60,40],['Scout.speed',4,4*Math.min(1,(60-10*2)*0.02)]])
  const reads = summary.dependencies.find(n=>n.id==='Scout.speed').inputs
  assert.deepEqual(reads,['Scout.pace','Scout.warmth'])
  data.authoring = {seed:trace.seed,reads,changes,outputs:trace.outputs}
}
console.log(JSON.stringify(data,null,2))
