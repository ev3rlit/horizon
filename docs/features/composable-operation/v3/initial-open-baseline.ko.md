# M8 기준 실험 · 첫 세션과 반복 개설

[설계](initial-open.ko.md) · [M8 전후 비교](m8-results.ko.md) · [기존 실행 전략 실험](measurements.ko.md) · [M2 집계 계약](../../../../tests/operation-multi.test.ts)

2026-12-26 · `feat/collections-v3`의 `c1d4d038` · Apple M1 Max · Node v24.18.0. **최적화 전 기준선**을 측정했다. 이 문서의 계측 코드는 당시 빌드에 맞춘 것이다. 현재 코드와의 비교에는 [공통 측정 도구](../../../../tests/operation-open-bench.mjs)를 사용한다.

## 첫 실행에서 무엇을 기다리는가

함선 20,000척의 `hp > 0` 조건에 건수·합계·최댓값을 각각 선언했다. 첫 함선의 체력은 12이고 나머지는 4다. 최초 결과 `(20000, 80008, 12)`와 첫 행의 체력을 0으로 바꾼 뒤 결과 `(19999, 79996, 4)`, 통지 한 번을 매번 확인했다.

`full`은 v3에서 내부 `multi: false`로 통합만 끈 대조군이다. `live`는 같은 식을 v3의 증분 경로로 연다. 둘 다 `rows.track`으로 만든 변경 표를 사용한다. **시작점은 이미 컴파일한 계획과 이미 생성한 표**다. 모듈 로딩·선언·컴파일·표 복제는 제외하고, `explain()`은 호출하지 않았다. `open` 안에서 처음 발생하는 슬롯별 계산식 연결은 포함된다.

아래는 조건별로 독립된 새 프로세스 20개에서 한 번씩 측정한 중앙값과 p95다. 각각 오름차순 10번째와 19번째 표본이며 단위는 ms다.

| 구간 | 전체 계산 중앙값 | 전체 계산 p95 | 증분 중앙값 | 증분 p95 |
| --- | ---: | ---: | ---: | ---: |
| 첫 `open` | 30.33 | 35.28 | 55.56 | 59.10 |
| 바로 이어진 첫 `read` | 0.022 | 0.032 | 0.034 | 0.042 |
| 첫 행 변경 확정·통지·읽기 | 9.207 | 10.401 | 0.535 | 0.675 |

**비용은 개설 시점에 집중된다.** 이 조건에서는 증분 세션이 첫 결과를 준비하는 시간이 약 25ms 더 길다. 앞서 다른 실행에서 나온 64.5–151.8ms는 네 번의 개별 관측치였다. 이번 값은 새 실험의 분포이며 두 관측치 사이에 최적화 변경은 없었다. 한 번만 조회하는 경우와 한 세션을 유지하며 계속 변경하는 경우를 나눠 평가한다.

## 개설 내부의 구간

`trace`는 `live`와 같은 계산에 시간 표시만 넣은 프로세스다. 첫 `open` 중앙값은 56.29ms, p95는 58.69ms였다. 아래 구간은 서로 다른 호출 경계에서 나뉜다. 구간별 중앙값을 합해 전체 중앙값으로 사용하지 않는다.

| 계측 구간 | 첫 개설 중앙값 | 첫 개설 p95 | 반복 개설 중앙값 범위 |
| --- | ---: | ---: | ---: |
| 두 초기 변경 목록 생성 `lists` | 6.87 | 10.13 | 1.54–1.99 |
| 검증 참여자 실행 `validation` | 11.67 | 12.72 | 5.20–5.69 |
| 집계 준비부터 행별 기여분 수집까지 `project` | 18.79 | 22.75 | 11.25–13.71 |
| 기여분을 그룹과 지표에 반영 `apply` | 13.65 | 18.84 | 11.88–13.13 |
| 결과 생성과 인덱스 설치 대부분 `finish` | 2.39 | 2.78 | 1.26–1.34 |

`apply`에는 구성원 순위 트리와 최댓값의 빈도 트리, 정확한 누적 및 그룹 크기 갱신이 함께 들어간다. 특정 트리 하나의 비용으로 환산할 수 없다. `project`에는 입력 순회, 필터, 값 검증과 임시 자료구조 생성도 포함된다. `finish`는 설치 중 통계를 반영하기 직전까지다. 이후 설치 마무리는 `installed`, 연결 전후의 나머지는 `other`로 분리했다.

## 같은 계획과 표로 새 세션을 여는 경우

매번 새 세션을 열고 첫 값을 읽은 뒤 구독자를 하나 등록한다. 한 행을 변경하고 값을 읽은 뒤 세션을 해제하고 원래 체력으로 복구한다. 표의 판은 계속 증가한다. 첫 개설 1회와 예열 20회를 제외하고 조건별 60회씩 측정했다. 정방향·역방향을 각각 두 번씩 실행한 **4개 프로세스의 범위**다.

| 행 수 | 경로 | `open` 중앙값 | `open` p95 | 매 세션의 첫 변경·통지·읽기 중앙값 |
| ---: | --- | ---: | ---: | ---: |
| 1,000 | 전체 계산 | 0.544–0.573 | 0.718–0.866 | 0.295–0.314 |
| 1,000 | 증분 | 1.225–1.280 | 2.137–2.484 | 0.018–0.022 |
| 20,000 | 전체 계산 | 14.24–14.70 | 19.65–24.98 | 8.156–9.033 |
| 20,000 | 증분 | 34.09–35.06 | 40.64–47.15 | 0.097–0.102 |

이 표의 변경 시간은 세션을 연 직후 첫 편집이다. 앞서 유지 중인 세션에 반복해서 편집했을 때의 약 0.028–0.030ms와 측정 조건이 다르다. 이번 입력은 전부 필터를 통과하고 체력의 고유 값이 두 개다. 임의 명단, 많은 그룹, 넓은 레코드, 비싼 계산 열에서도 같은 결과가 나오는지는 아직 확인하지 않았다.

## 재실행 결과

아래 명령 전체를 한 번 더 실행했다. 새 프로세스 20개씩에서 2만 행 첫 개설 중앙값은 전체 계산 30.38ms, 증분 55.53ms였다. 계측한 기여분 생성 19.08ms, 인덱스 반영 13.49ms로 우선순위도 같았다. 반복 개설에서 증분 경로의 p95는 프로세스에 따라 41.67–84.47ms로 벌어졌다. 긴 지연의 원인은 확인하지 못했다. 후보 검증에서는 중앙값과 별도로 p95가 큰 실행의 할당과 GC 기록을 확인한다.

## 재현

워크트리 루트에서 Node 24.18.0과 Python 3을 사용한다. `npm run build:core`로 해당 커밋의 배포용 JS를 만든 뒤 아래 블록을 Bash에서 실행한다. 첫 개설은 `중앙값/p95`, 반복 개설은 `중앙값 최솟값/최댓값`과 `p95 최솟값/최댓값` 순서로 출력한다. JSONL 파일에는 프로세스별 수치가 남는다. RSS는 프로세스 최고치이며 인덱스 보유량을 뜻하지 않는다.

계측은 해당 빌드에서 [표의 연결](../../../../packages/engine/src/composition/change-set.ts#L161)과 [집계 준비·설치](../../../../packages/engine/src/composition/materialized.ts#L317) 경계에만 시간을 기록한다. `trace` 프로세스 안에서만 로딩 중인 모듈에 표시를 삽입한다. 소스와 빌드 파일은 변경하지 않는다. 빌드 모양이 달라지면 각 위치를 한 번만 찾았는지와 전체 표시 아홉 개를 검사하다가 멈춘다. 두 빌드의 바뀐 경계를 함께 확인하는 실험은 [M8 실행 기록](m8-results.ko.md)의 `trace` 모드에 있다. 채택 여부는 계측을 끈 실행으로 판정한다.

```bash
set -e
measure_open() {
  N="$1" MODE="$2" COLD="$3" node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { z } from 'zod'

const cold = process.env.COLD === '1'
const n = Number(process.env.N)
const mode = process.env.MODE
assert.ok(n >= 2 && ['full', 'live', 'trace'].includes(mode))
const now = () => performance.now()
let marks
if (mode === 'trace') {
  globalThis.markOpening = () => marks?.push(now())
  const points = {
    'change-set.js': [
      'const changes = Array.from(entries,',
      'p.prepare({ revision, changes }).install();',
      'participants.add(p);',
    ],
    'materialized.js': [
      'for (const list of rows.values())',
      'let candidate = index;',
      'scanned += evaluated;',
    ],
  }
  registerHooks({
    load(url, context, next) {
      const result = next(url, context)
      if (!url.includes('/dist/core/composition/')) return result
      const boundaries = points[url.split('/').at(-1)]
      if (!boundaries) return result
      let source = Buffer.from(result.source).toString()
      for (const token of boundaries) {
        assert.equal(source.split(token).length, 2, token)
        source = source.replace(token, 'globalThis.markOpening(); ' + token)
      }
      return { ...result, source }
    },
  })
}
const { rows } = await import('./dist/core/composition/index.js')
const { diagnostics } = await import('./dist/core/operation/optimizer.js')
const {
  collection: c,
  field,
  fields,
  inputs,
  compare,
  compile,
} = await import('./dist/core/operation/index.js')
const schema = { fleet: z.array(z.object({ id: z.number(), hp: z.number(), lane: z.string() })) }
const hp = field('hp')
const fleet = c.filter(inputs(schema).fleet, compare.above(hp, 0))
const q = fields({ n: c.count(fleet), total: c.sum(fleet, hp), max: c.max(fleet, hp) })
const data = Array.from({ length: n }, (_, id) => ({ id, hp: id ? 4 : 12, lane: 'north' }))
const plan = compile(q, { inputs: schema, [diagnostics]: { multi: mode !== 'full' } }).value
const table = rows.track(data)
const times = {}
let first
for (let i = -21; i < (cold ? -20 : 60); i++) {
  marks = []
  const t0 = now()
  const opened = plan.open({ inputs: { fleet: table } })
  const t1 = now()
  const steps = marks
  marks = undefined
  const s = opened.value
  const value = s.read()
  const t2 = now()
  assert.deepEqual(value, { n, total: 4 * n + 8, max: 12 })
  assert.equal(s.mode.kind, mode === 'full' ? 'full' : 'incremental')
  if (i === -21) first = t1 - t0
  let events = 0
  s.subscribe(() => events++)
  const edit = [{ id: 0, patch: { hp: 0 } }]
  const t3 = now()
  table.commit(edit)
  const changed = s.read()
  const t4 = now()
  assert.equal(events, 1)
  assert.deepEqual(changed, { n: n - 1, total: 4 * (n - 1), max: 4 })
  s.dispose()
  table.commit([{ id: 0, patch: { hp: 12 } }])
  if (!cold && i < 0) continue
  const sample = { open: t1 - t0, read: t2 - t1, edit: t4 - t3 }
  if (mode === 'trace') {
    assert.equal(steps.length, 9)
    const [a, b, c, d, e, f, g, h, j] = steps
    Object.assign(sample, {
      lists: b - a + e - d,
      validation: c - b,
      project: f - e,
      apply: g - f,
      finish: h - g,
      installed: j - h,
      other: a - t0 + d - c + t1 - j,
    })
  }
  for (const [k, v] of Object.entries(sample)) (times[k] ??= []).push(v)
}
table.dispose()
const stats = Object.fromEntries(
  Object.entries(times).map(([k, x]) => {
    x.sort((a, b) => a - b)
    return [k, (cold ? [x[0]] : [x[29], x[56]]).map((v) => +v.toFixed(5))]
  }),
)
console.log(JSON.stringify({ n, mode, cold, first, stats, rssKiB: process.resourceUsage().maxRSS }))
JS
}
out=$(mktemp)
echo "측정 결과는 $out 에 저장됩니다"
for round in {1..10}; do
  for mode in full live trace trace live full; do measure_open 20000 "$mode" 1; done
done >> "$out"
for n in 1000 20000; do
  for mode in full live trace trace live full full live trace trace live full; do
    measure_open "$n" "$mode" 0
  done
done >> "$out"
python3 -c 'import json, sys, math
from collections import defaultdict
groups = defaultdict(list)
for line in sys.stdin:
    x = json.loads(line)
    groups[x["n"],x["mode"],x.get("cold",False)].append(x)
for (n, mode, cold), rows in groups.items():
    def span(a):
        a = sorted(a)
        v = [a[math.ceil(p*len(a))-1] for p in (0.50,0.95)] if cold else [a[0],a[-1]]
        return "/".join(f"{i:.5g}" for i in v)
    print(n, mode, "cold" if cold else "reopen", len(rows))
    for k in rows[0]["stats"]:
        print(k,*(span([r["stats"][k][i] for r in rows]) for i in range(1 if cold else 2)))' < "$out"
```
