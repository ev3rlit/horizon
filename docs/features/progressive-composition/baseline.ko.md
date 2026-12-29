# Progressive Composition · 현행 엔진으로 해 본 세 가지 실험

[03 구현](progress.ko.md#implementation) 전의 기준이다. 이 문서의 이전 작성기와 행 수를 재현할 때는 `65189177`의 소스를 사용한다. 통합본은 `node docs/features/progressive-composition/cost.mjs`로 센다.

[기획안](proposal.ko.md) · [설계 피드백](feedback.ko.md) · [개발 계획](development.ko.md)

2026-12-29, 로컬 `main`의 HEAD `65189177`, Node.js 24.18.0, 저장소 루트에서 실행했다. 다른 작업의 변경이 있는 작업본이다. 아래는 **기존 엔진**을 사용한 재현 절차다. 새 API, 처리 시간, 화면 품질, 관람자 반응을 입증하지 않는다.

<a id="groups"></a>

## 1. 묶는 기준을 함수 하나로 바꿀 수 있는가

[현재 조립 코드](../../../examples/procedural-modeling/motorcycle/design.ts)에서 `wheels`, `frame`, `power`, `body`, `fixtures`가 각각 새로 더하는 그룹을 가져왔다. `stages`의 누적 결과 다섯 개를 한 번 더 연결하면 이미 조립한 부품이 중복된다. 완성된 패키지만 읽었을 때는 이 다섯 경계를 알 수 없다.

| 계산한 선언 | 묶음 수 | 각 묶음이 끝날 때까지 포함된 그룹 수 |
| --- | ---: | --- |
| `list(ids)` | 1 | 18 |
| `sections` | 5 | 5, 8, 12, 15, 18 |
| `c.chunk(ids, 1)` | 18 | 1부터 18까지 |
| `pipe(ids, pairs)` | 9 | 2, 4, 6, 8, 10, 12, 14, 16, 18 |
| `c.flatMap(sections, pairs)` | 11 | 2, 4, 5, 7, 8, 10, 12, 14, 15, 17, 18 |

모든 결과에서 묶음을 풀어 원래 ID 열과 대조했다. 특히 `pairs`를 적용하는 위치만 바꿔도 15번째 옆 덮개와 16번째 전조등 사이에 멈출 수 있는지가 달라진다. 실험은 ID를 나누는 계산까지다. 각 묶음이 유효한 편집인지, 언제 원본에 반영되는지는 다음 계약에서 다룬다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { collection as c, compile, execute, inputs, list, partial, pipe } from 'everlight-engine/operation'
import { wheels } from './examples/procedural-modeling/motorcycle/wheels.ts'
import { frame } from './examples/procedural-modeling/motorcycle/frame.ts'
import { power } from './examples/procedural-modeling/motorcycle/power.ts'
import { body } from './examples/procedural-modeling/motorcycle/body.ts'
import { fixtures } from './examples/procedural-modeling/motorcycle/fixtures.ts'
const families = [wheels, frame, power, body, fixtures].map(xs => xs.map(x => x.id))
const schema = { sections: z.array(z.array(z.string())) }
const { sections } = inputs(schema)
const ids = c.flatMap(sections, xs => xs)
const split = (size, xs) => c.chunk(xs, size)
const pairs = partial(split, 2)
const variants = [list(ids), sections, c.chunk(ids, 1), pipe(ids, pairs), c.flatMap(sections, pairs)]
for (const expr of variants) {
  const plan = compile(JSON.parse(JSON.stringify(expr)), { inputs: schema })
  if (!plan.ok) throw plan.error
  const groups = execute(plan.value, { inputs: { sections: families } })
  if (!groups.ok) throw groups.error
  assert.deepEqual(groups.value.flat(), families.flat())
  const ends = []
  for (const batch of groups.value) ends.push((ends.at(-1) ?? 0) + batch.length)
  console.log(groups.value.length, ends.join(','))
}
JS
```

저장한 대상은 작성 함수가 반환한 Operation 데이터다. `pairs`라는 자바스크립트 함수를 저장하지 않았다. 문자열 ID 대신 수치·버전이 중요한 실제 입력을 바인딩할 때도 선언과 입력 스키마를 일치시켜야 한다.

<a id="source"></a>

## 2. 같은 결과와 같은 파일을 어떻게 구별하는가

[촬영용 원본](../live-authoring/ember/ember.model.package)과 [명령 기록](../live-authoring/ember/commands.ko.md)을 고정했다. 기존 문서 소유자에 다섯 번 나눠 조립하고 동일하게 시트와 전조등 높이를 고친 뒤 되돌리기와 다시 하기를 거쳤다. 첫 열기는 판 0이고 차체 뒤의 시트 수정이 판 4를 차지한다.

| 조립 직후 | 문서 판 | 그룹 | 배치 |
| --- | ---: | ---: | ---: |
| 바퀴 | 0 | 5 | 30 |
| 프레임 | 1 | 8 | 52 |
| 동력계 | 2 | 12 | 75 |
| 차체 | 3 | 15 | 90 |
| 마감 | 5 | 18 | 112 |

- 다섯 단계로 편집한 전달본 전체는 보관된 18그룹 촬영본과 바이트까지 같았다. 촬영 명령 23개를 이번에 다시 송신한 것은 아니다.
- 완성형 `motorcycleProject('finish')`에 같은 최종 높이를 넣어 읽으면 `root`와 `modules`는 같았다. `parts.json`은 동일하고 `ember.json`의 텍스트와 프로젝트 다이제스트는 달랐다. 한 번에 생성하는 코드와 조립하며 원문을 보존하는 코드의 직렬화 방식이 다르다.
- 18그룹에 `sites` 항목이 19개 있다. `wheel`에 두 곳이 있다. 112개는 생성된 배치 수다. 112개를 각각 독립 편집할 수 있다는 근거로 쓰지 않는다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { createLiveModel } from './packages/editor/src/live/documents.ts'
import { motorcycleProject, extendMotorcycle } from './examples/procedural-modeling/motorcycle/design.ts'
import { read } from './examples/procedural-modeling/pickup/parameters.ts'
const movie = readFileSync('docs/features/live-authoring/ember/ember.model.package', 'utf8')
const model = createLiveModel({ id: 'ember' })
const send = edit => model.apply({ target: { generation: 1 }, baseRevision: model.observe().revision, ...edit })
const source = () => read(readModelProjectSync({ packageText: model.source() }))
try {
  for (const phase of ['wheels', 'frame', 'engine', 'body', 'finish']) {
    await send(phase === 'wheels' ? { open: motorcycleProject() } : { source: extendMotorcycle(source(), phase) })
    const { revision, groups, placements } = model.observe()
    console.log(phase, revision, groups.length, placements)
    if (phase === 'body') await send({ values: { saddleHeight: 840 } })
  }
  await send({ values: { lampHeight: 865 } })
  await send({ history: 'undo' })
  assert.equal(model.observe().values.lampHeight, 815)
  await send({ history: 'redo' })
  assert.ok(model.source() === movie)
  const spec = motorcycleProject('finish')
  const root = JSON.parse(spec.files[0].text)
  root.values = { saddleHeight: 840, lampHeight: 865 }
  spec.files[0].text = JSON.stringify(root, null, 2)
  const direct = read(readModelProjectSync(spec))
  const staged = source()
  assert.deepEqual(direct.root, staged.root)
  assert.deepEqual(direct.modules, staged.modules)
  assert.notEqual(direct.digest, staged.digest)
  assert.equal(direct.files[1].text, staged.files[1].text)
  assert.notEqual(direct.files[0].text, staged.files[0].text)
  console.log('sites', staged.root.groups.flatMap(g => g.sites).length, 'values', model.observe().values)
} finally { model.close() }
JS
```

<a id="fold"></a>

## 3. 화면 없이 중간값을 다음 계산에 넘길 수 있는가

기존 `collection.reduce`가 한 묶음을 순서대로 계산한다. 이 실험에서 각 행은 `이전 값 × factor + delta`를 뜻한다. `run`은 반환값을 다음 입력으로 넘기는 단순한 비교용 코드다. 실행 계획을 한 번만 만들고, 다른 순서와 분할에 다시 사용했다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { collection as c, compile, execute, inputs, lookup, math } from 'everlight-engine/operation'
const schema = { start: z.number(), changes: z.array(z.object({ factor: z.number(), delta: z.number() })) }
const { start, changes } = inputs(schema)
const value = result => {
  if (!result.ok) throw result.error
  return result.value
}
const apply = (x, rule) => math.add(math.multiply(x, lookup(rule, 'factor')), lookup(rule, 'delta'))
const plan = value(compile(c.reduce(changes, start, apply), { inputs: schema }))
const triple = { factor: 3, delta: 0 }
const plusFour = { factor: 1, delta: 4 }
const double = { factor: 2, delta: 0 }
function run(groups) {
  let start = 2
  return groups.map(changes => {
    start = value(execute(plan, { inputs: { start, changes } }))
    return start
  })
}
assert.deepEqual(run([[triple, plusFour, double]]), [20])
assert.deepEqual(run([[triple], [plusFour], [double]]), [6, 10, 20])
assert.deepEqual(run([[triple, plusFour], [double]]), [10, 20])
assert.deepEqual(run([[plusFour, triple, double]]), [36])
JS
```

세 가지 분할에서 마지막 값은 20이었다. 첫 두 연산을 바꾸면 36이다. 따라서 순서가 보존됐는지 확인하는 시험에 쓸 수 있다. 이 비교기는 순수한 계산만 다룬다. 실제 소유자가 변경을 거절하거나 응답을 잃었을 때의 진행 위치는 [PC06·PC07](development.ko.md#cases)에서 별도로 확인한다.

<a id="cost"></a>

## 4. 비교 대상과 회귀 검사

[그룹별 촬영 도구](../live-authoring/ember/parts.mts)는 73행, 빈 줄과 `//`로 시작하는 주석 행을 제외하면 68행이다. 여기에는 CLI 인자 처리와 높이 조절도 들어 있다. **68행 전체를 없앨 수 있는 비용으로 잡지 않는다.** 비교할 때는 두 경로가 모두 제공해야 하는 기능과 보조 함수까지 먼저 맞춘다.

같은 Prettier 설정을 적용하면 기존 [단계별 진입부](../../../examples/procedural-modeling/motorcycle/author.mts)는 12행·431바이트, 별도로 추가한 촬영용 진입부는 68행·2,371바이트다. 바이트는 계산 대상 행을 줄바꿈 하나로 연결한 UTF-8 길이다. 기본 경로를 유지하면서 다른 변형까지 지원할 때 늘어나는 작성량을 [04의 방법](development.ko.md#measure)으로 비교한다.

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs'
import { format, resolveConfig } from 'prettier'
for (const file of ['examples/procedural-modeling/motorcycle/author.mts',
                    'docs/features/live-authoring/ember/parts.mts']) {
  const code = await format(readFileSync(file, 'utf8'), { ...await resolveConfig(file), filepath: file })
  const lines = code.split('\n').filter(x => x.trim() && !x.trimStart().startsWith('//'))
  console.log(file, lines.length, Buffer.byteLength(lines.join('\n')))
}
JS
wc -l docs/features/live-authoring/ember/parts.mts
awk 'NF && $1 !~ /^\/\// {n++} END {print n}' docs/features/live-authoring/ember/parts.mts
node --import tsx --test --test-concurrency=2 tests/composition-functional.test.ts tests/live-runtime/motorcycle.test.ts tests/live-runtime/extension.test.ts tests/live-runtime/documents.test.ts tests/live-runtime/composed.test.ts tests/live-runtime/session.test.ts tests/live-runtime/game.test.ts
node --import tsx --test tests/operation-position.test.ts tests/execution-clock.test.ts
```

함수 합성·조립 확장과 재사용·위젯 입력과 이력·세대·권한·중복 요청 등을 다룬 기존 시험 42개와 목록 분할·실행 시계 시험 31개가 통과했다. 실패와 건너뜀은 0개였다. [새 인수 시험](development.ko.md#cases)은 구현 후 독립적으로 실행해야 한다.
