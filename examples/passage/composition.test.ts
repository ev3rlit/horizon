import assert from 'node:assert/strict'
import test from 'node:test'
import { observe } from './checks'

for (const profile of ['wgsl-compute', 'glsl-raster']) {
  test(
    'R1: Passage is valid but frame alone cannot supply linear scene colour on ' + profile,
    async () => {
      for (const [variant, id] of [
        ['default', 'passes'],
        ['temporal', 'render.unknownModule'],
        ['frame-temporal', 'render.missingProducer'],
      ]) {
        const { observed, difference } = await observe(variant, profile, 'plan', 'passage')
        assert.equal(difference, null)
        assert.equal(observed.outcome, variant === 'default' ? 'compiled' : 'rejected')
        assert.equal(observed.facts[0].id, id)
        if (id === 'passes')
          assert.deepEqual(observed.facts[0].value, [
            'surveyLand',
            'surveyWeather',
            'sky',
            'dress',
            'castShadow',
            'traveller',
            'expose',
            'shutter',
            'screen',
          ])
        else
          assert.match(
            JSON.stringify(observed.facts[0].value),
            variant === 'temporal'
              ? /temporal\.reprojection uses frame\.position/
              : /temporal\.prepare reads scene\.color/,
          )
      }
    },
  )
}
