# Collections v3 설계 근거와 v2 재현 실험

[기술 제안서](proposal.ko.md) · [구현 계획](development.ko.md) · [v2 측정 기록](../v2/progress.ko.md)

## 확인한 범위

2026-12-26, `main`의 `31c3b7b8`, Node 24.18.0. 아래 검사를 기존 패키지 진입점과 저장소의 TypeScript 구현 양쪽에서 실행했다. **v2로 표현 가능한 의미와 v3에서 해결할 실행 비용**을 가르는 실험이다. v3 이름의 공개 함수는 호출하지 않는다.

| 질문 | 실행 결과 | 설계에 반영한 점 |
| --- | --- | --- |
| `rows.project`와 `map + fields`가 다른가 | 정규화된 `plan.document`가 같고 행마다 `ship`, `health`만 남았다 | 같은 표현을 생성하는 `c.project`를 제안한다 |
| 레코드 하나와 레코드 배열의 차이는 무엇인가 | `fields`로 만든 집계는 객체 한 개, `map`으로 만든 체력은 숫자 배열 | 프로젝션 예제에 입력과 결과 모양을 함께 싣는다 |
| 필터·프로젝션·그룹·정렬·제한을 한 번에 조합하면 어떤가 | 함수 합성식과 단계형 파이프라인의 저장 문서가 같고 최상위 항로는 북쪽 2척·총 체력 16이다 | 두 작성 방식을 같은 컴파일러에서 처리한다 |
| 빈 목록의 조건식과 분할을 어떻게 표현하는가 | 빈 목록의 존재·전칭은 각각 거짓·참이다. 세 척을 분할하면 생존 두 척과 침몰 한 척이 입력 순서로 남는다 | 기존 `some`, `not`, `facet`을 재사용한다 |
| 집합과 위치 연산을 표현할 수 있는가 | 문자열 목록의 순서·중복, 길이가 다른 두 목록의 대응, 마지막 불완전한 묶음을 확인했다 | 순서와 중복 규칙을 계약으로 고정한다 |
| 세 지표를 따로 선언하면 어떤 실행 계획이 선택되는가 | 독립식은 전체 계산, 단일 `summarize`는 증분 계산이다 | 같은 입력을 쓰는 지표를 찾아 묶는 규칙부터 확장한다 |

## 재현 명령

저장소 루트에서 실행한다. 패키지 빌드가 현재 소스와 다르거나 없다면 먼저 `npm run build:core`로 맞춘다. 소스를 직접 시험하려면 두 Everlight import를 각각 `./packages/engine/src/composition/index.ts`와 `./packages/engine/src/operation/index.ts`로 바꾼다.

```bash
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { rows } from 'everlight-engine/composition'
import {
  collection as c, compare, compile, execute, field, fields, inputs, list, logic,
} from 'everlight-engine/operation'

const schemas = { fleet: z.array(z.object({ id: z.string(), hp: z.number(), lane: z.string() })) }
const { fleet } = inputs(schemas)
const ships = [
  { id: 'N1', hp: 12, lane: 'north' },
  { id: 'S1', hp: 0, lane: 'south' },
  { id: 'N2', hp: 4, lane: 'north' },
]
const get = result => {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
const link = expr => get(compile(expr, { inputs: schemas }))
const run = (expr, data = ships) => get(execute(link(expr), { inputs: { fleet: data } }))
const columns = { ship: field('id'), health: field('hp') }
const mapped = c.map(fleet, fields(columns))
const projected = rows.pipe(fleet, rows.project(columns))
assert.deepEqual(link(mapped).document, link(projected).document)
assert.deepEqual(run(projected), [
  { ship: 'N1', health: 12 }, { ship: 'S1', health: 0 }, { ship: 'N2', health: 4 },
])
assert.deepEqual(run(c.map(fleet, field('hp'))), [12, 0, 4])
assert.deepEqual(run(fields({ count: c.count(fleet), total: c.sum(fleet, field('hp')) })),
  { count: 3, total: 16 })

const alive = compare.above(field('hp'), 0)
const anyAlive = c.some(fleet, alive)
const allAlive = logic.not(c.some(fleet, logic.not(alive)))
assert.deepEqual(run(list(anyAlive, allAlive)), [true, false])
assert.deepEqual(run(list(anyAlive, allAlive), []), [false, true])

const totals = c.groupBy(
  c.map(c.filter(fleet, alive), fields({ lane: field('lane'), health: field('hp') })),
  { lane: field('lane') },
  { ships: c.count, strength: group => c.sum(group, field('health')) },
)
const strongest = c.limit(c.sortBy(totals, c.desc('strength')), 1)
const pipeline = rows.pipe(
  fleet,
  rows.where(alive),
  rows.project({ lane: rows.field('lane'), health: rows.field('hp') }),
  rows.groupBy({ lane: rows.field('lane') }, {
    ships: rows.count(), strength: rows.sum(rows.field('health')),
  }),
  rows.sortBy(rows.desc('strength')),
  rows.limit(1),
)
assert.deepEqual(run(strongest), [{ lane: 'north', ships: 2, strength: 16 }])
assert.deepEqual(run(pipeline), run(strongest))
assert.deepEqual(link(pipeline).document, link(strongest).document)

const tagged = c.map(fleet, row => fields({
  item: row, pass: compare.above(rows.lookup(row, 'hp'), 0),
}))
const split = rows.pipe(tagged, rows.facet({
  passed: [rows.where(rows.field('pass')), rows.flatMap(rows.op('array', rows.field('item')))],
  failed: [rows.where(rows.op('not', rows.field('pass'))), rows.flatMap(rows.op('array', rows.field('item')))],
}))
assert.deepEqual(run(split), { passed: [ships[0], ships[2]], failed: [ships[1]] })

const a = list('B', 'A', 'B', 'C')
const b = list('C', 'D', 'C')
const member = x => c.some(b, y => compare.equals(x, y))
const union = c.distinct(c.flatMap(list(a, b), row => row))
const common = c.filter(c.distinct(a), member)
const diff = c.filter(a, x => logic.not(member(x)))
assert.deepEqual(run(list(union, common, diff)), [['B', 'A', 'C', 'D'], ['C'], ['B', 'A', 'B']])

const length = xs => rows.op('length', xs)
const at = (xs, i) => rows.lookup(xs, i)
const indexes = c.range(0, rows.op('min', length(a), length(b)))
const zipped = c.map(indexes, i => list(at(a, i), at(b, i)))
assert.deepEqual(run(zipped), [['B', 'C'], ['A', 'D'], ['B', 'C']])

const starts = c.filter(c.range(0, length(a)), i => compare.equals(rows.op('mod', i, 3), 0))
const chunks = c.map(starts, i => c.map(
  c.range(i, rows.op('min', rows.op('add', i, 3), length(a))),
  j => at(a, j),
))
assert.deepEqual(run(chunks), [['B', 'A', 'B'], ['C']])
console.log('projection, conditions, partition, sets, zip and chunk passed')

const living = c.filter(fleet, alive)
const hp = field('hp')
const independent = fields({ n: c.count(living), total: c.sum(living, hp), max: c.max(living, hp) })
const summary = c.summarize(living, { n: c.count, total: g => c.sum(g, hp), max: g => c.max(g, hp) })
const source = Array.from({ length: 20000 }, (_, i) =>
  ({ id: String(i), hp: i === 0 ? 12 : 4, lane: 'north' }))
for (const expr of [independent, summary]) {
  const table = rows.track(source)
  const session = get(link(expr).open({ inputs: { fleet: table } }))
  const before = session.statistics().scanned
  assert.deepEqual(session.read(), { n: 20000, total: 80008, max: 12 })
  table.commit([{ id: '0', patch: { hp: 0 } }])
  assert.deepEqual(session.read(), { n: 19999, total: 79996, max: 4 })
  console.log(session.mode.kind, before, session.statistics().scanned - before)
  session.dispose()
  table.dispose()
}
JS
```

v3에서 같은 코드를 실행한 결과다. 독립식도 명시적 집계처럼 한 행만 다시 투영한다.

```text
projection, conditions, partition, sets, zip and chunk passed
incremental 20000 1
incremental 20000 1
```

기준 커밋 `31c3b7b8`의 출력은 다음과 같다. [M0 대조군](../../../../tests/operation-v3-baseline.test.ts)은 통합을 끄고 이 동작을 따로 검사한다.

```text
projection, conditions, partition, sets, zip and chunk passed
full 60000 59997
incremental 20000 1
```

두 수는 최초 `scanned`와 변경 후 증가량이다. 전체 계산은 세 집계에 들어온 행을 더해 19,999 × 3을 기록한다. 증분 계산은 변경 후 기여분을 다시 만든 원본 한 행을 센다. **속도 배수로 읽을 수 없다.** 두 선언의 값은 변경 전후 모두 같아야 한다. 독립식의 `full` 기록은 v2 대조군에서만 기대한다.

## 기준 실험의 한계

추가로 검증한 내용은 [구현 기록](progress.ko.md)과 [실측 보고서](measurements.ko.md)에 정리했다.

- `a`와 `b`는 작고 순수한 상수 식이다. 이 코드를 그대로 일반화하면 중첩 `some`에서 오른쪽 식을 반복 실행할 수 있다. 실제 구현에서는 입력을 순서대로 한 번씩 바인딩해야 한다.
- `chunk`는 크기 3의 예다. 입력 길이만큼 색인을 생성하므로 기존 `range` 상한과 메모리 비용이 있다. 잘못된 크기의 거부, 큰 입력 처리와 묶음별 할당량은 별도 검사 대상이다.
- `rows.facet` 예제는 판정 결과를 먼저 기록한다. 한 번 분류한 결과를 두 번 읽는 비용은 남는다. 한 번 순회하는 실행기의 효과와 오류 보존은 구현 후 대조한다.
- 동적 출력 키를 갖는 `keyBy`와 신규 함수의 TypeScript 추론, 외부 호출 횟수, 거부 시 동작은 이 실험으로 검증하지 않았다. [단계별 통과 조건](development.ko.md)에서 별도로 다룬다.

## v2와 v3 간의 저장 문서 교환

[호환성 검사](../../../../tests/operation-compat.mjs)는 v2 공개 진입점을 별도 인자로 받는다. 기준 커밋의 빌드가 있는 위치를 지정한다.

```bash
node --import tsx tests/operation-compat.mjs /path/to/v2/dist/core/operation/index.js
```

- v2에서 작성한 세 식을 v3에서 읽고, v3에서 작성한 `project`, `every`, `partition`, `chunk`, `zip`, `union`, `intersection`, `difference`를 v2에서 읽었다. JSON·YAML 두 형식 모두 값을 비교했다.
- `keyBy`와 `fromEntries`는 동적 필드 생성 구문을 사용한다. v2에서 JSON 문서를 열면 둘 다 실행 전에 `schema.invalid`로 거부했다. 이 노드를 저장하기 전에 읽는 쪽부터 갱신한다.
