import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { packMaterialGraph } from '@everlight/rendering/material'
import { pathToFileURL } from 'node:url'
import { host, materialPath } from './play.mjs'

const ref = (ref, port = 'value') => ({ ref, port })
export function recipe(stage, seed = 29) {
  const graph = JSON.parse(
    readFileSync(new URL('../../../libraries/materials/icelandic-lava/v1.graph.json', import.meta.url)),
  )
  const options = graph.source.program.compose[1].options.body.compose[0].options
  options.seed = seed
  const rock = graph.definitions.find((d) => d.use === 'rock.icelandicLava@1')
  const calls = rock.body.compose
  const f = (name) => calls.find((c) => c.options.as === name).options
  const add = (use, as, props) => {
    calls.push({ use: use + '@1', options: { as, ...props } })
    return ref(as)
  }
  assert(['study', 'plates', 'finish'].includes(stage))
  if (stage !== 'study') {
    Object.assign(options, {
      angle: -0.46,
      pitchM: 0.217,
      chipM: 0.083,
      warpM: 0.0069,
      plates: 0.574,
      chips: 0.229,
      swell: 0.378,
      pores: 0.007,
    })
    f('frame').scale = [0.85, 1.13]
    Object.assign(f('hill'), { sizeM: 0.325, gain: 0.36 })
    f('baseHeightWeight4').right = 0.114
    f('baseHeightWeight5').right = 0.027
    f('baseHeightSum0').left = 0.454
    f('relief').points = [
      [-0.13, 0.041],
      [0.14, 0.19],
      [0.37, 0.31],
      [0.54, 0.489],
      [0.73, 0.75],
      [1.08, 0.99],
    ]
    f('slabs').lip = 0.09
    // Reuse the same joint function in an elongated frame. Its edge gates broken debris.
    const cut = calls.findIndex((c) => c.options.as === 'broken')
    const tail = calls.splice(cut)
    const strike = add('transform', 'strike', {
      at: ref('bent'),
      scale: [0.51, 1.54],
      angle: 0.11,
      offsetM: [0.1, 0.04],
    })
    const ledge = add('field.lavaJoint', 'ledge', {
      at: strike,
      seed: { arg: 'seed' },
      pitchM: 0.18,
      salt: 43,
      lip: 0.082,
    })
    const split = add('combine', 'split', { op: 'subtract', left: 0.12, right: ref('ledge', 'edge') })
    const strata = add('combine', 'strata', { op: 'add', left: split, right: ref('weathering') })
    calls.push(...tail)
    Object.assign(f('broken'), { from: strata, source: [-0.071, 0.25], target: [0.01, 1.14] })
    const end = calls.splice(calls.findIndex((c) => c.options.as === 'relief'))
    const veins = add('combine', 'terrace', { left: ledge, right: 0.125, op: 'multiply' })
    const relief = add('combine', 'rocky', { left: ref('baseHeight'), right: veins, op: 'add' })
    calls.push(...end)
    f('relief').from = relief
    f('clinker').pitchM = 0.034
    f('tooth').gain = 0.36
    f('shards').lip = 0.101
    const joint = graph.definitions.find((d) => d.use === 'field.lavaJoint@1')
    const facet = (n) => joint.body.compose.find((c) => c.options.as === n).options
    facet('bevel').source = [0, 0.094]
    facet('join').target = [0.61, 1]
    facet('cross').right = 0.24
    facet('relief').right = 0.102

    f('weathering').gain = 0.41
    f('hairline').source = [0, 0.016]
    f('eastCurl').gain = 0.44
    f('northCurl').gain = 0.44
  }
  if (stage === 'finish') {
    f('lightnessWeight0').right = 0.17
    f('lightnessWeight1').right = 0.22
    f('lightnessWeight2').right = 0.136
    f('lightnessWeight4').right = 0.22
    f('lightnessWeight7').right = 0.078
    f('lightnessWeight10').right = 0.078
    f('lightnessSum0').left = 0.399
    f('roughWeight1').right = -0.003
    f('roughWeight2').right = 0.012
    options.roughBias = 0.935
    // Only shading changes after this point. Keep the displacement field intact.
    const gain = add('remap', 'localGain', {
      from: ref('broken'),
      source: [0, 1.29],
      target: [1.395, 1.19],
    })
    const core = add('scaleSlope', 'core', { from: ref('stone'), gain })
    const texture = add('fineSlope', 'texture', {
      from: core,
      mask: ref('broken'),
      relief: ref('tooth'),
      depthM: 0.0012,
    })
    const mask = add('number', 'coverage', { value: 0.113 })
    rock.outputs.value = add('respond', 'rind', {
      from: texture,
      mask,
      tiltDeg: [14, 58],
      roughness: 0.95,
      color: [0.016, 0.016, 0.012],
    })
  }
  if (stage !== 'study') {
    const joint = graph.definitions.find((d) => d.use === 'field.lavaJoint@1')
    for (const c of calls) if (c.use === joint.use) c.use = 'field.lavaJoint@2'
    joint.use = 'field.lavaJoint@2'
    rock.use = stage === 'plates' ? 'rock.lavaPlates@1' : 'rock.icelandicLava@2'
    graph.catalog.use = rock.use
    graph.source.program.compose[1].options.body.compose[0].use = rock.use
    for (const [key, param] of Object.entries(rock.inputs))
      param.default = key === 'seed' ? 29 : options[key]
  }
  return {
    bundle: packMaterialGraph(graph, host),
    render: { width: 512, height: 512, extentM: graph.catalog.extentM },
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const doc = recipe('finish')
  writeFileSync(materialPath, JSON.stringify(doc) + '\n')
  console.log(doc.bundle.digest)
}
