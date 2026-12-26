# 기존 API로 검증한 범위

[설계 개요](README.md) · [구현 순서와 인수 조건](development.ko.md)

기준은 `650648b0`이다. 1~3은 기존 공개 함수, 4는 추가로 내부 모의 장치와 예제 장면을 사용한다. 아래 명령은 저장소 루트에서 이 문서의 JavaScript 블록을 각각 독립된 Node 프로세스로 실행한다. 브라우저나 실제 GPU를 사용하지 않는다.

```sh
npm run build:core
python3 - <<'PY'
from pathlib import Path
import os, re, subprocess

text = Path('docs/features/rendering/v2/verification.ko.md').read_text()
examples = re.findall(r'^```js\n(.*?)\n```$', text, re.M | re.S)
assert len(examples) == 4
for i, code in enumerate(examples, 1):
    env = os.environ.copy()
    if i == 4:
        env['TSX_TSCONFIG_PATH'] = 'examples/rendering/tsconfig.json'
    subprocess.run(['node', '--import', 'tsx', '--input-type=module'],
                   input=code, text=True, check=True, env=env)
    print(f'{i} 통과')
PY
```

## 1. 같은 라이브러리로 선언을 다시 전개할 수 있는가

여기서는 Bloom 옵션 하나만 등록한다. 제안한 구현은 [매개변수 정의](../../../../packages/rendering/src/features/post/bloom.ts)에서 입력 스키마를 만들어야 한다. 실험에서만 강도 범위를 직접 적었다.

```js
import assert from 'node:assert/strict'
import { z } from 'zod'
import { defineFeature, library } from 'everlight-engine/composition'
import { declarationReader } from 'everlight-engine/authoring'
import { render } from './packages/rendering/src/index.ts'
import { bloom } from './packages/rendering/src/features/index.ts'

const lib = library({
  'post.bloom@1': defineFeature(
    z.strictObject({ intensity: z.number().min(0).max(1) }),
    options => bloom(options),
  ),
})
const source = { version: 1, compose: [lib.use('post.bloom@1', { intensity: 0.02 })] }
const read = declarationReader(data => render.define('yard', ...lib.expand(data)))
const old = read.json(JSON.stringify(source))
const edited = structuredClone(source)
edited.compose[0].options.intensity = 0.8
const next = read.json(JSON.stringify(edited))
const intensity = doc => doc.features[0].implementations[0].passes
  .find(p => p.id === 'bloom.apply').uniforms.bloom_intensity.value
assert.deepEqual([intensity(old), intensity(next)], [0.02, 0.8])
assert.equal(render.hash(next), render.hash(render.define('yard', bloom({ intensity: 0.8 }))))
assert.equal(render.hash(next), render.hash(read.yaml(
  'version: 1\ncompose:\n  - use: post.bloom@1\n    options: { intensity: 0.8 }\n'
)))
edited.compose[0].options.intensity = 2
assert.equal(lib.expandResult(edited).ok, false)
```

이 실험은 호출을 다시 전개하면 값이 일치함을 확인한다. 기존에 저장된 Render IR의 매개변수만 편집하는 경로는 여전히 결함이 있다. 전체 장면 링크와 장치별 검사는 [A 단계](development.ko.md#A)에 있다.

## 2. 섭씨 슬롯에 켈빈을 바로 꽂으면 어떻게 되는가

```js
import assert from 'node:assert/strict'
import { checkConnection, frequency } from 'everlight-engine/composition'
import { cadence } from 'everlight-engine/signals'
import { range, kelvin, convert, measureResult } from 'everlight-engine/units'

const clock = cadence('weather', frequency(4))
const source = { direction: 'output', range: range('K', 250, 310), space: 'scalar', clock }
const target = { direction: 'input', range: range('degC', -40, 50), space: 'scalar', clock }
const direct = checkConnection({ source, target })
assert.equal(direct.ok, false)
assert.equal(direct.error.code, 'unit.mismatch')
function toC(value) {
  const r = measureResult(convert(kelvin(value), 'degC'))
  assert.ok(r.ok)
  return r.value.value
}
assert.ok(Math.abs(toC(280) - 6.85) < 1e-10)
const converted = { ...source, range: range('degC', toC(250), toC(310)) }
assert.ok(checkConnection({ source: converted, target }).ok)
```

이 결과는 기존 엔진이 검사할 수 있는 범위를 보여 준다. 현재 렌더링 슬롯이 이 검사를 호출한다는 뜻은 아니다. 실제 연결에서는 변환한 범위와 값에 같은 변환을 적용한다.

## 3. 하나의 습도 격자를 게임과 화면에서 읽을 수 있는가

```js
import assert from 'node:assert/strict'
import { z } from 'zod'
import { axis, lattice, space, scalarField, sampleField } from 'everlight-engine/field'
import {
  inputs, fields, math, compare, compile, execute, pipe, lambda, partial, invoke, curry,
} from 'everlight-engine/operation'
import { createRaster, sampleRaster } from './packages/rendering/src/features/index.ts'

const ground = space('valley', 'm')
const grid = lattice(ground, axis(0, 1, 2), axis(0, 1, 2))
const soil = scalarField(grid, 'normalized', [0.2, 0.4, 0.6, 0.8],
  { edge: 'clamp', filter: 'linear' })
const schemas = { x: z.number(), z: z.number() }
const { x, z: north } = inputs(schemas)
const wet = sampleField(soil, { space: ground, x, z: north })
const scale = lambda(['gain', 'amount'], ({ gain, amount }) => math.multiply(gain, amount))
const half = partial(scale, 0.5)
const variants = [
  math.multiply(0.5, wet),
  pipe(wet, amount => invoke(half, amount)),
  curry(scale)(0.5)(wet),
]
const plans = variants.map(darkening => {
  const r = compile(fields({ wet, darkening, slippery: compare.atLeast(wet, 0.6) }),
    { inputs: schemas })
  assert.ok(r.ok)
  return r.value
})
for (const plan of plans) assert.deepEqual(plan.document, plans[0].document)
const raster = createRaster({ columns: 2, rows: 2, spacing: 1, origin: [0, 0] },
  Float32Array.from(soil.values))
for (const [x, z, expected] of [[0, 0, 0.2], [1, 0, 0.4], [0, 1, 0.6],
  [1, 1, 0.8], [0.5, 0.5, 0.5], [-1, 0, 0.2]]) {
  const result = execute(plans[0], { inputs: { x, z } })
  assert.ok(result.ok)
  assert.ok(Math.abs(result.value.wet - expected) < 1e-12)
  assert.equal(result.value.slippery, expected >= 0.6)
  assert.equal(result.value.darkening, 0.5 * result.value.wet)
  assert.ok(Math.abs(sampleRaster(raster, x, z) - result.value.wet) < 1e-6)
}
```

`partial`은 첫 인자부터 채운다. 이 예에서 0.5는 강도 계수이고 `wet`은 두 번째 인자다. 원본 하나에서 기존 CPU 격자 두 표현을 만들어 비교했다. 직렬화된 Field 참조의 자동 연결, 셰이더 실행, 장치별 오차는 후속 검증 대상이다.

## 4. 제안한 JSON을 실제 통합 장면의 두 계획에 적용할 수 있는가

이 블록은 예제의 경로 별칭이 필요하다. 저장소 루트에서 `TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx --input-type=module`로 실행한다. [제안서](proposal.ko.md)의 첫 JSON을 직접 읽는다. 기존 낮 장면에서 Bloom을 뺀 구성을 호스트에 등록하고, 제안 문서에서 기존 라이브러리가 받는 `program`만 전개한다.

```js
import assert from 'node:assert/strict'
import { z } from 'zod'
import { defineFeature, library } from 'everlight-engine/composition'
import { render } from './packages/rendering/src/index.ts'
import { bloom } from './packages/rendering/src/features/index.ts'
import { createRecordingDevice } from './packages/rendering/src/device/recording.ts'
import { document } from './examples/rendering/physical/document.ts'
const base = render.define('yardBase', document, render.remove('bloom'))
const lib = library({
  'example.yardBase@1': defineFeature(z.strictObject({}), () => base),
  'post.bloom@1': defineFeature(z.strictObject({
    intensity: z.number().min(0).max(1), levels: z.number().int().min(2).max(8),
  }), options => bloom(options)),
})
const text = (await import('node:fs')).readFileSync('docs/features/rendering/v2/proposal.ko.md', 'utf8')
const source = JSON.parse(text.split('```json\n')[1].split('\n```')[0])
const result = lib.expandResult(source.program)
assert.ok(result.ok, JSON.stringify(result.error))
const expanded = render.define(source.id, ...result.value)
for (const compute of [true, false]) {
  const caps = createRecordingDevice({ compute }).capabilities
  const plan = render.compile(expanded, caps)
  const apply = plan.passes.find(({ pass }) => pass.id === 'bloom.apply').pass
  assert.equal(apply.uniforms.bloom_intensity.value, 0.8)
  assert.equal(plan.passes.filter(({ pass }) => /^bloom\.down\d+$/.test(pass.id)).length, 5)
  console.log(compute, plan.passes.length, apply.uniforms.bloom_intensity)
}
```

| 모의 장치 | 계획의 전체 패스 | Bloom 축소 단계 | 적용 강도 |
| --- | ---: | ---: | ---: |
| 컴퓨트 지원 | 224 | 5 | 0.8 |
| 컴퓨트 미지원 | 124 | 5 | 0.8 |

단계와 강도가 검사 대상이다. 전체 패스 수는 해당 코드의 관측값이다. 이 경로에서는 공통 라이브러리의 출력 크기 제한에 걸리지 않았다. 이 실험은 제안한 외피 스키마, 월드 연결, GPU 실행을 검증하지 않는다.
