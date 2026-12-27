# API Document v2 · 조회와 합성 실험

[제안서](proposal.ko.md) · [가이드 초안](shore.ko.md) · [Passage의 기존 실험](../../../../examples/passage/docs/features/graphics/verification.ko.md)

2026-12-26 · Node.js v22.16.0 · HEAD `86c6b757`과 당시 작업 트리. 렌더링 패키지에 커밋 전 수정이 있고 Passage도 미추적 상태다. 저장소 루트에서 기존 의존성을 사용했다. 예제와 글에 있는 코드는 검토한 뒤 명시적으로 실행했다. 아래 실험은 배포용 색인과 예제 파일을 바꾸지 않는다.

## 1. 같은 CLI에 가이드 한 편을 더하면

[색인 생성기](../../../../packages/capability/src/compile.ts)로 메모리에서 다시 만든 색인과 디스크의 `dist/core/api.json` 해시가 일치했다. `schemaVersion`은 2, TypeScript는 7.0.2, 해시 앞 12자리는 `17770319b3a4`였다. 이 버전 값과 제안서의 v1·v2는 별개다. 재현할 때 색인이 없으면 [조회 규칙](../../../../rules/engine-usage/README.md)에 따라 먼저 `npm run build:core`로 만든다.

```sh
node --import tsx --input-type=module <<'NODE'
import { readFileSync } from 'node:fs'
import { compileIndex } from './packages/capability/src/compile.ts'
const disk = JSON.parse(readFileSync('dist/core/api.json', 'utf8'))
const fresh = compileIndex(process.cwd())
console.log(disk.schemaVersion, disk.typescript, disk.hash, fresh.hash === disk.hash)
NODE
```

**대조군 A**는 기존 색인 47편, 423절이다. `uses`에 `@everlight/rendering` 계열 공개 경로가 들어 있는 절은 0개였다. **비교군 B**는 A에 [해안 가이드](shore.ko.md)를 기존 [parseGuide](../../../../packages/capability/src/guides.ts)로 파싱해 `rendering/shore`라는 임시 ID로 한 편 덧붙였다. [CLI의 실제 진입 함수](../../../../packages/cli/src/cli.ts)에 두 색인을 각각 주입했다. 순위 함수, 검색어, 결과 제한과 CLI 명령은 그대로다.

| `find guide` 입력 | A의 첫 결과 | B에서 새 가이드의 첫 순위 | 해당 절 |
| --- | --- | ---: | --- |
| `검은 모래` | `world/terrain#8` | 2 | `rendering/shore#1` |
| `체적 구름` | `world/worlds#8` | 1 | `rendering/shore#1` |
| `시간축 렌더링` | `world/crossing#6` | 1 | `rendering/shore#1` |
| `temporalResolve` | `architecture/core#1` | 1 | `rendering/shore#3` |

두 조건에서 `terrain`, `cloudLayer`, `waterShading`, `deferredLighting`, `temporalResolve`를 모두 조회할 수 있었다. A에서 다섯 API의 호출 예는 모두 `packages/rendering/tests/` 아래였고 연결 가이드가 없었다. B에서는 **5개 모두 가이드로 연결**됐다. `temporalResolve`의 상세에서 교체 절을 다시 열어 `render.remove`까지 확인했다.

**과대 해석을 막는 반례**도 있다. B의 `terrain` 상세는 지형 선언 절과 마지막 검증 절을 함께 보여 줬다. 마지막 절에는 패스 ID `terrain.draw`가 등장한다. 현재 수집기는 가져온 이름에 점을 붙인 표기에서 전체 이름이 없으면 앞 이름으로 돌아간다. 따라서 이 연결은 문서에 등장했다는 단서다. 실제 호출을 증명하려면 [타입 검사기가 식별한 호출](../../../../packages/capability/src/examples.ts)이나 예제 실행 근거가 필요하다.

<details>
<summary>CLI 비교 재현 · 기존 색인을 읽고 메모리에서만 가이드 추가</summary>

```sh
node --import tsx --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { runCli } from './packages/cli/src/cli.ts'
import { createRegistry } from './packages/cli/src/index.ts'
import { parseGuide } from './packages/capability/src/guides.ts'

const a = JSON.parse(readFileSync('dist/core/api.json', 'utf8'))
const published = new Set([
  ...[...a.functions, ...a.constants].flatMap(x => [x.id, ...x.aliases]),
  ...a.types.flatMap(x => x.paths),
])
const file = 'docs/features/api-document/v2/shore.ko.md'
const id = 'rendering/shore'
const guide = { id, file, topic: '렌더링',
  ...parseGuide(readFileSync(file, 'utf8'), id, published) }
const { hash, ...content } = a
const updated = { ...content, guides: [...a.guides, guide] }
const b = { ...updated,
  hash: 'sha256:' + createHash('sha256').update(JSON.stringify(updated)).digest('hex') }
const registry = createRegistry()
const all = a.guides.flatMap(g => g.sections)
console.log(hash, a.guides.length, all.length,
  all.filter(s => s.uses.some(u => u.startsWith('@everlight/rendering'))).length)
for (const index of [a, b]) {
  const json = JSON.stringify(index)
  const query = async (...args) => {
    const host = { project: '.', permissions: ['read'], apiIndex: async () => json,
      read: () => assert.fail('unexpected read') }
    const result = await runCli([...args, '--json'], registry, 'probe', () => host)
    if (result.code) throw Error(result.stderr || result.stdout)
    return JSON.parse(result.stdout).value
  }
  for (const term of ['검은 모래', '체적 구름', '시간축 렌더링', 'temporalResolve']) {
    const r = await query('find', 'guide', term, '--limit', '3')
    console.log(term, r.total, r.items.map(item => item.id))
    if (index === b) assert.ok(r.items.some(item => item.id.startsWith(id + '#')))
  }
  const names = 'terrain,cloudLayer,waterShading,deferredLighting,temporalResolve'
  const result = await query('describe', 'api', names, '--module', '@everlight/rendering/features')
  assert.equal(result.items.length, 5)
  const back = result.items.filter(i => i.guides?.some(g => g.startsWith(id + '#')))
  console.log('linked', back.length, 'of', result.items.length)
  if (index === b) {
    assert.equal(back.length, 5)
    const sections = back.find(i => i.id.endsWith('#temporalResolve')).guides
    const section = sections.find(g => g.startsWith(id + '#') && g.includes('교체')).split(' ')[0]
    console.log(section, back.find(i => i.id.endsWith('#terrain')).guides)
    const read = await query('describe', 'guide', section)
    assert.ok(read.guides[0].text.includes("render.remove('resolve.bilinear'"))
  }
}
NODE
```

</details>

비교군은 가이드 파일의 자동 수집, 패키지 배포, 새 예제 명령을 시험하지 않는다. 작성자가 같은 과제에서 고른 검색어 네 개다. 다른 표현에서의 검색 품질과 처음 보는 에이전트의 성공률은 [별도 평가](proposal.ko.md#evaluation)로 남긴다.

## 2. 기존 장면에서 누가 쓰고 읽는가

[렌더링 전용 CLI](../../../../packages/rendering/tools/render.ts)는 주어진 장면의 계획을 설명한다. `offline`을 명시했다. [세션 로더](../../../../packages/rendering/tools/session.ts)는 장면 모듈을 불러오므로 신뢰하는 저장소 예제에만 실행한다.

```sh
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx packages/rendering/tools/render.ts \
  explain scene.resolved --scene examples/rendering/water/calm.scene.ts --backend offline --frames 2
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx packages/rendering/tools/render.ts \
  explain scene.color --scene examples/rendering/sky/storm.scene.ts --backend offline --frames 2
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx packages/rendering/tools/render.ts \
  inspect resources --scene examples/rendering/water/calm.scene.ts --backend offline --frames 2
```

- 잔잔한 바다의 `scene.resolved`는 `frame`이 선언한다. `resolve.bilinear`와 `bloom.apply`가 쓰고 노출과 블룸, 톤 매핑이 읽는다. 쓰는 패스가 여러 개여도 서로 다른 단계일 수 있다.
- 폭풍의 `scene.color`는 지오메트리 발광, 주변광과 직접광, 하늘과 구름 합성이 쓰고 `resolve.bilinear`가 읽는다. 이 장면에 시간축 복원이 이미 켜졌다고 추론하면 틀린다.
- 잔잔한 바다는 `waterScene`을 호출하지만 `ground`를 생략한다. `scene.depth` 작성자는 `geometry.drawEarly`와 `geometry.drawLate` 두 개다. 기본 장면 함수 안에 `terrain()` 호출이 있어도 이 입력의 계획에는 `terrain.draw`가 없다.

## 3. 물 예제에서 합성하고 보간을 교체하면

[초안](shore.ko.md)의 첫 코드는 지형 문서를 펼치고 직접광의 계약을 읽는다. 나머지 두 블록은 `waterScene`의 선택 입력으로 257 × 257 경사면과 어두운 재질, 구름과 파도를 구성한 뒤 복원 방법을 바꾼다. 아래 명령은 본문의 세 블록을 직접 읽어 실행한다.

| 바꾼 부분 | 결과 |
| --- | --- |
| 해안에서 `ground`만 생략 | 두 구성에서 지형 패스가 사라지고 수면 셰이딩은 남는다. |
| 이중선형 보간을 두고 시간축 복원 추가 | 두 구성 모두 `render.ambiguousOrder`. `scene.resolved`의 `resolve` 단계에서 두 패스가 경쟁한다. |
| `resolve.bilinear` 제거 후 `temporalResolve()` 추가 | 두 구성 모두 `water.reactive`, `temporal.prepare`, `temporal.accumulate`, `temporal.sharpen`이 계획에 추가되고 `water.shade`도 달라졌다. |
| 기록 장치에 640 × 360으로 0초와 1/60초 제출 | WGSL·compute 허용과 GLSL·compute 미허용에서 각각 2회 제출. 두 번째 프레임에서 지형, 구름, 조명, 물과 복원, 표시를 확인했다. |

`scene.depth`의 지형 쓰기, `scene.color`의 물과 구름 쓰기, `scene.reactive`의 수면 쓰기가 각각 `temporal.prepare`로 이어진다. [기록 장치](../../../../packages/rendering/src/device/recording.ts)는 실제 셰이더를 실행하지 않는다. 여기서 `ran`은 호스트가 해당 작업을 수행·제출한 기록이다. 실기 백엔드의 화면과 프레임 시간은 이 결과로 판정할 수 없다.

<details>
<summary>선언과 반례, 두 장치 구성의 프레임 제출을 검사하는 명령</summary>

```sh
(
set -eu
source_file=docs/features/api-document/v2/shore.ko.md
guide_code() {
  awk -v first="$1" -v last="$2" '
    /^```js$/ { n++; live=1; next }
    /^```/ { live=0 }
    live && n>=first && n<=last { print }
  ' "$source_file"
}
export TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json
guide_code 1 1 | node --import tsx --input-type=module
{
  guide_code 2 3
  cat <<'NODE'
import assert from 'node:assert/strict'
import { createRecordingDevice } from '@everlight/rendering/device'
import { createRenderer } from '@everlight/rendering/host'

const contract = render.describeFeature(temporalResolve())
assert.deepEqual(contract.requires, ['scene.color', 'scene.depth'])
assert.ok(contract.slots.uses.includes('frame.position'))
for (const compute of [true, false]) {
  const device = createRecordingDevice({ compute })
  const renderer = createRenderer({ device, modules: scene.modules })
  try {
    const cap = device.capabilities
    const { ground, ...withoutGround } = shore
    assert.equal(ground.material.id, 'darkSand')
    const before = render.compile(base.document, cap)
    const openSea = render.compile(waterScene(withoutGround).document, cap)
    const ids = plan => new Set(plan.passes.map(p => p.pass.id))
    assert.ok(ids(before).has('terrain.draw') && !ids(openSea).has('terrain.draw'))
    assert.ok(ids(before).has('water.shade') && ids(openSea).has('water.shade'))
    const bad = render.compileResult(render.define('bad', base.document, temporalResolve()), cap)
    assert.equal(bad.ok, false)
    assert.equal(bad.error.code, 'render.ambiguousOrder')
    assert.equal(bad.error.context.resource, 'scene.resolved')
    assert.equal(bad.error.context.stage, 'resolve')
    const view = await renderer.view({ ...scene, id: 'probe', size: [640, 360] })
    view.render({ time: 0, delta: 0, cut: true })
    view.render({ time: 1 / 60, delta: 1 / 60 })
    const report = view.inspect()
    assert.equal(report.execution.submitted, 2)
    const diff = render.diff(before, view.plan)
    assert.deepEqual(diff.passes.removed, ['resolve.bilinear'])
    const added = ['water.reactive', 'temporal.prepare', 'temporal.accumulate', 'temporal.sharpen']
    assert.deepEqual(diff.passes.added, added)
    const ran = new Set(report.passes.filter(p => p.state === 'ran').map(p => p.pass))
    for (const id of ['terrain.draw', 'cloud.trace', 'lighting.direct', 'water.shade',
      'cloud.composite', ...added, 'present.show']) assert.ok(ran.has(id), id)
    const { resources } = render.inspect(view.plan)
    for (const [name, from] of [['scene.depth', 'terrain.draw'], ['scene.color', 'water.shade'],
      ['scene.color', 'cloud.composite'], ['scene.reactive', 'water.reactive']]) {
      const r = resources.find(item => item.id === name)
      assert.ok(r.producers.includes(from) && r.consumers.includes('temporal.prepare'), name)
    }
    console.log(device.language, report.execution.submitted, bad.error.code, diff.passes)
  } finally {
    renderer.dispose()
    device.dispose()
  }
}
NODE
} | node --import tsx --input-type=module
)
```

</details>

## 4. 같은 기능을 기존 Passage에 바로 붙이면

[Passage](../../../../examples/passage/scene.ts)는 Vite의 원문 셰이더 가져오기를 쓰고 `plan`을 내보낸다. 앞의 `RenderScene` 기본 내보내기 예제와 로드 방법이 달라 [예제 설정](../../../../examples/passage/vite.config.ts)을 사용한다.

| 입력 | 두 구성의 컴파일 결과 |
| --- | --- |
| 기존 선언 | `surveyLand`, `surveyWeather`, `sky`, `expose`, `shutter`, `screen` |
| 시간축 복원만 추가 | `render.unknownModule` · `temporal.reprojection`에서 참조한 `frame.position`이 없다. |
| 공통 프레임과 시간축 복원 추가 | `render.missingProducer` · `temporal.prepare`가 읽는 `scene.color`를 쓰는 패스가 없다. |

각 실패는 컴파일러가 먼저 보고한 원인이다. 누락된 입력의 전체 목록은 기능 계약과 대조한다. 아래 명령은 원본 장면의 데이터를 바꾸지 않는다.

<details>
<summary>기존 데모에 두 가지 변경을 넣어 컴파일하는 명령</summary>

```sh
(
  cd examples/passage
  node --import tsx --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { runnerImport } from 'vite'
import config from './vite.config.ts'
import { render } from '../../packages/rendering/src/index.ts'
import { frame, temporalResolve } from '../../packages/rendering/src/features/index.ts'
import { createRecordingDevice } from '../../packages/rendering/src/backend.ts'
const { module: { plan } } = await runnerImport('./scene.ts', {
  configFile: false, resolve: config.resolve,
})
for (const compute of [true, false]) {
  const device = createRecordingDevice({ compute })
  try {
    for (const extra of [[], [temporalResolve()], [frame(), temporalResolve()]]) {
      const result = render.compileResult(render.define('probe', plan, ...extra), device.capabilities)
      const codes = [null, 'render.unknownModule', 'render.missingProducer']
      assert.equal(result.ok ? null : result.error.code, codes[extra.length])
      console.log(device.language, result.ok
        ? result.value.passes.map(p => p.pass.id)
        : [result.error.code, result.error.message])
    }
  } finally {
    device.dispose()
  }
}
NODE
)
```

</details>

실험 3과 4는 출발점이 다르다. 실험 3은 재사용 가능한 조합이 있다는 근거다. 실험 4는 완성된 데모를 전환하려면 장면색과 깊이를 제공할 경계를 다시 설계해야 한다는 근거다. 두 장면의 연출, 캐릭터, 지형과 성능이 같다는 결론을 내릴 수 없다.

## 5. 기존 동작 회귀 검사

아래 3개 파일에서 22건이 통과했다. 현재 API 조회와 가이드 검색, CLI 응답, 시간축 복원에 대한 검사다. v2의 새 명령과 에이전트 평가는 여기 포함되지 않는다.

```sh
node --import tsx --test --test-concurrency=1 --test-reporter=spec \
  packages/capability/tests/api.test.ts packages/cli/tests/functions.test.ts \
  packages/rendering/tests/temporal.test.ts
```
