// Cold recording device, with no draw or GPU. Use the product policy and compiler.
// Compare complete printed programs, binding data and source locations, not only keys.
import assert from 'node:assert/strict'
import { writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createRecordingDevice } from '@everlight/rendering/device'
import { render } from '@everlight/rendering'
import * as lighting from '@everlight/rendering/lighting'
import { surveyLighting } from '../../../../../../examples/rendering/spatial-scan/hybrid-renderer.ts'
import { aerial } from '../../../../../../examples/rendering/spatial-scan/aerial.ts'
import { rasterBindings } from '../../../../../../examples/rendering/spatial-scan/offline.ts'
import * as obs from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
import { createPipelineCache } from '../../../../../../packages/rendering/src/host/pipelines.ts'
import { preparePlan } from '../../../../../../packages/rendering/src/host/program.ts'
import { joinModules } from '../../../../../../packages/rendering/src/host/inputs.ts'
import { hash } from '../03/collect.mjs'
const [label, ids = 'tower-fhd,basin-fhd', targets = 'wgsl,glsl', trials = '1'] = process.argv.slice(2)
const root = join(import.meta.dirname, 'linking', label)
mkdirSync(root, { recursive: true })
for (const id of ids.split(','))
  for (const trial of trials.split(','))
    for (const lang of targets.split(',')) {
      const path = join(root, [id, lang, trial].join('-') + '.json')
      if (existsSync(path)) continue
      const device = createRecordingDevice({ compute: lang === 'wgsl', language: lang })
      const p = lighting.projector(),
        settings = surveyLighting(),
        cache = createPipelineCache(device)
      const player = obs.playback(obs.view(id)),
        frame = player('cold', 0)
      const runs = []
      let prior, last
      for (const mode of ['direct', 'virtual', 'hybrid', 'virtual', 'direct']) {
        const t0 = performance.now()
        const scene = p.project(frame, settings[mode], rasterBindings(frame))
        const doc = scene.scene.document
        const active = mode === 'direct' ? doc : render.define(doc.id + '.aerial', doc, aerial())
        const t1 = performance.now()
        let init
        const ready = await preparePlan(active, device, cache, joinModules(scene.modules), (r) => {
          if (!r.done) init = performance.now()
        })
        const t2 = performance.now()
        const programs = ready.programs.flatMap((ps, i) =>
          ps.map(({ linked }, index) => ({
            id: linked.label,
            planned: ready.plan.passes[i].programs[index].key,
            compiled: linked.key,
            full: hash(JSON.stringify(linked)),
            shared: prior?.programs[i]?.[index]?.linked === linked,
          })),
        )
        const known = new Map(last?.programs.map((x) => [x.planned, x]))
        const common = programs.filter((row) => known.has(row.planned))
        const matching = common.filter((row) => row.full === known.get(row.planned).full)
        const identity = ready.programs
          .flat()
          .filter(({ linked }) => prior?.programs.flat().some((old) => old.linked === linked)).length
        last = {
          mode,
          document: hash(render.serialize(active)),
          plan: ready.plan.hash,
          programs,
          projectionMs: t1 - t0,
          prepareMs: t2 - t1,
          untilPipelinesMs: init - t1,
          acquireMs: t2 - init,
          count: programs.length,
          samePlannerKey: common.length,
          samePrintAndBinding: matching.length,
          identities: identity,
          cache: cache.statistics(),
        }
        prior?.release()
        prior = ready
        runs.push(last)
        console.log(
          label,
          id,
          trial,
          lang,
          mode,
          Math.round(last.projectionMs),
          Math.round(last.prepareMs),
          last.count,
          last.samePlannerKey,
          last.samePrintAndBinding,
          identity,
        )
      }
      prior.release()
      assert.equal(cache.statistics().live, 0)
      cache.clear()
      p.controller.dispose()
      device.dispose()
      writeFileSync(
        path,
        JSON.stringify(
          { label, id, lang, trial, source: frame.sourceKey, camera: frame.viewKey, runs },
          null,
          2,
        ) + '\n',
        { flag: 'wx' },
      )
    }
