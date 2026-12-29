# 공통 함수로 어디까지 재질을 만들 수 있는가

[01 Ultra 분석 요약](analysis.ko.md) · [제안서](proposal.ko.md) 5~7·12·19~24·32~36·38~45장 · [MapSynth 실험](mapsynth.ko.md) · 2026-12-27 · `ce06723a`

**레시피 호출을 편집 원본으로 두면 같은 선언에서 표면과 평가식을 각각 만들 수 있다.** 예를 들어 콘크리트 박리 면적을 바꾸는 옵션 하나가 바탕색·깊이·거칠기에 함께 영향을 준다. 원본에는 그 옵션을 한 번 기록하고 각 출력에서 해당 경로를 찾을 수 있어야 한다. 엔진은 이미 호출 등록과 전개, 수식 실행, 표면 합성을 제공한다. 이들을 잇는 재질별 입력·출력 검사와 원본 추적은 설계가 필요하다.

## 현행 코드에서 재사용할 부분

| 작업 | 확인한 공개 경로와 제약 | 콘크리트에 적용할 방법 |
| --- | --- | --- |
| 함수 등록과 검색 | `everlight-engine/composition`의 [`defineFeature`, `compose`](../../../packages/engine/src/composition/dsl.ts#L49-L81)와 [`library`](../../../packages/engine/src/composition/library.ts#L160-L256)가 옵션 스키마, `use`, `catalog`, `search`, 순서대로 전개하는 `expand`를 제공한다. `compose`는 목록을 한 단계 펼친다. | 호스트가 신뢰하는 레시피를 등록한다. 문서에는 판본이 있는 이름과 옵션만 담는다. 전개 결과의 재질 타입과 참조는 별도로 검사한다. |
| 원본과 전개 결과 | `everlight-engine/modeling`은 [원본 호출과 출력](../../../packages/engine/src/modeling/source.ts#L29-L44), [라이브러리 내용 식별자와 호출 범위](../../../packages/engine/src/modeling/source.ts#L245-L308), [내장 Operation 연결](../../../packages/engine/src/modeling/source.ts#L325-L338)을 구분한다. `compileModelSource`가 허용하는 출력은 모델링 어휘로 제한된다. | 이 구조를 본떠 호출 ID와 옵션 경로를 보관한다. `library.expand`의 콜백에서 호출 번호·전개 조각 번호·`sourcePath`를 받아 원본을 찾는다. 한 옵션이 두 출력을 만든다면 두 경로 모두 보존한다. |
| 값의 조합 | `everlight-engine/operation`의 [`lambda`·`partial`·`invoke`](../../../packages/engine/src/composition/functional.ts#L184-L222)는 인수를 고정하고 호출 시 일반 선언으로 치환한다. [정규화 문서](../../../packages/engine/src/operation/normal.ts#L21-L44)는 `value`와 공유 `views`를 담고 [계획](../../../packages/engine/src/operation/plan.ts#L101-L142)은 입력·최적화·증분 가능성을 설명한다. | 건조·습윤 끝값을 고정한 수식을 여러 후보에 쓴다. 서로 다른 작성법이 [같은 문서](../../../tests/operation.test.ts#L71-L107)가 될 수 있으므로 원본 함수명과 편집 경로를 정규화 결과에서 복원하려 하지 않는다. |
| 표면과 층 | `@everlight/rendering/material`의 [`surface.layers`·`surface.wet`·`surface.settle`](../../../packages/rendering/src/features/material/surface.ts#L373-L432)은 아래 표면과 순서에 의존한다. [`shading.clearCoat`](../../../packages/rendering/src/features/material/surface.ts#L208-L216)는 별도 광학 모델이다. | 박리로 노출될 바탕 위에 남은 마감과 침전물을 순서대로 얹는다. 위아래를 바꾼 경우와 마스크가 0인 경우를 각각 비교한다. [`math.blend`](../../../packages/engine/src/operation/math.ts#L45-L52)는 두 숫자를 섞을 때 쓴다. |
| 공간 표본 | [`operation.field`](../../../packages/engine/src/operation/index.ts#L44-L52)는 행의 열을 읽는다. [`everlight-engine/field`](../../../packages/engine/src/field/operations.ts#L10-L35)의 `sampleField`와 `readSurface`는 지면 좌표에서 값을 얻는다. [렌더링의 `field.slot`](../../../packages/rendering/src/features/material/field.ts#L227-L230)은 위치를 받아 스칼라를 반환하는 셰이더 함수를 쓴다. | 입자 배치 후보와 지면 측정에는 앞의 두 경로를 사용한다. 3D 표면의 미분과 경계 필터를 보존하려면 렌더링 필드에서 검증한다. |

### 무엇을 공유할 것인가

[배치별 마감 키](analysis-authoring.ko.md)가 가리키는 레시피에 원본 호출 ID, 라이브러리 판본과 내용 식별자, 입력·출력 타입, 단위, 좌표계, 의존 관계, 원본 경로를 기록하는 방안을 제안한다. 예를 들어 `wall.finish`의 박리 마스크는 한 번 선언하고 색·높이·거칠기에서 참조한다. 참조 공유와 [실제 계산 횟수](analysis-execution.ko.md)는 따로 검사한다. 같은 마스크를 구운 결과를 읽을 때도 원본 경로를 유지해야 한다.

- **등록 경계** · 수치 연산이 부족한 경우 [`primitive`와 `algebra`](../../../packages/engine/src/composition/algebra.ts#L91-L109)가 호스트의 순수 수치 구현과 판본·오류를 묶는다. [`math.apply`](../../../packages/engine/src/operation/math.ts#L53-L58)는 그 호출을 수식에 넣는다. 이 등록만으로 셰이더 코드나 이웃 표본 접근 방법이 정해지지 않는다. 새 연산을 추가하기 전에 기존 함수의 합성으로 실패하는 입력과 필요한 출력부터 남긴다.
- **동적 값** · [`everlight-engine/context`](../../../packages/engine/src/context/schema.ts#L44-L70)의 입력 범위와 갱신 시점, [미리보기와 구독](../../../packages/engine/src/context/runtime.ts#L350-L381)을 활용한다. `rain → wetness`를 미리 볼 때 표면은 그대로 두고, 확정 후 바뀐 값만 호스트가 렌더링 입력에 전달하는 방식이다. [`checkConnection`](../../../packages/engine/src/composition/ports.ts#L26-L67)으로 포트 간 단위·범위·공간·시점 일치를 확인할 수 있다. 실험에서 강우량 0.5는 확정할 때 한 번만 통지됐고 1.2는 `context.range`로 거절됐다. 컨텍스트에서 [재질 입력](../../../packages/rendering/src/features/material/index.ts#L24-L33)까지의 자동 연결은 확인되지 않았다.
- **변경 범위** · 색 보정만 바꿀 때 시드·박리 위치·높이·법선을 유지한다. 반대로 박리 함수 교체 시 의존하는 채널의 산출물을 갱신한다. [모델링의 경로 시험](../../../tests/modeling-source.test.ts#L15-L87)처럼 호출 순서를 바꿔도 ID로 원본 옵션을 찾아야 하며, 중복 ID·순환 참조·미등록 판본은 해당 호출에서 거절해야 한다. 층의 순서는 출력 의미에 포함한다.

## MapSynth 결과를 기존 질의로 검산

[측정 CSV](verification/result.csv)의 같은 스캔에서 보정에 사용한 시드 7을 빼고 8~11의 거리 네 개씩을 산술평균했다. 공개 패키지와 현재 소스의 공개 진입점 모두 다음 결과를 냈다.

| 조건 | 시드 수 | 평균색 거리의 평균 · sRGB 0~255 | 기울기 대역 거리의 평균 |
| --- | ---: | ---: | ---: |
| 보정 전 | 4 | 82.43465 | 6.4884 dB |
| 보정 후 | 4 | 5.99175 | 6.4884 dB |

색 보정 후에도 기울기 거리는 시드별로 그대로다. [법선 Y 반전 사례](mapsynth.ko.md)처럼 두 거리 모두 놓치는 오류도 있다. 후보 선정 시 방향이 있는 법선과 고정 조명에서의 오차를 별도 열로 유지해야 한다.

1. **측정** · 이미지에서 대역별 에너지와 경사를 추출하는 작업은 [기존 실험](verification/replay.ko.md)에서 수행했다. 이번 검산은 이미 계산한 행을 입력으로 삼았다. `collection.range → map → filter`로 후보를 만들고 [`math.keyedRandom`](../../../packages/engine/src/composition/algebra.ts#L297-L310)으로 정수 좌표와 시드별 값을 정할 수 있다. MapSynth와 난수열이 일치하는지는 별도 검증 대상이다.
2. **집계** · [`collection.groupBy`](../../../packages/engine/src/operation/collection.ts#L253-L304)의 측정값 하나에는 집계 하나만 허용된다. 대역별 dB 차이가 입력이면 제곱의 평균을 구하고 다음 `map`에서 제곱근을 취한다. 이미 계산한 위 표의 거리에는 이 절차를 다시 적용하지 않는다. [빈 집합의 평균](../../../packages/engine/src/operation/collection.ts#L159-L168)은 `null`이다. 시험 조건별 누락·중복 시드를 먼저 검사한다.
3. **질의 선택** · 단일 스냅샷용 [`rows.compileQuery`](../../../packages/engine/src/composition/aggregate-query.ts#L15-L33)는 빈 외부 포트로 연결하고 그 자리에서 세션을 연다. 이름 있는 입력·호스트 포트·후보별 독립 세션이 필요하면 `operation.compile` 후 `plan.open` 또는 일회성 `execute`를 쓴다. 실행 시간 분포는 [`everlight-engine/metrics`](../../../packages/engine/src/metrics/query.ts#L27-L50)의 분위수·표준편차를 검토한다. 히스토그램·요약 조회에는 [시간 창](../../../packages/engine/src/metrics/query.ts#L125-L141)이 필요하다.

## 재현과 검증 범위

공개 API에서 직접 관찰한 실패는 서로 다르다. 옵션 `coat=1.2`는 전개할 때 `compose[0].options.coat`에서 거절된다. 같은 1.2를 수식의 가중치로 주면 `blend(0.8,0.2,w)`는 실행 중 `math.weight`를 돌려주고, `interpolate`는 약 0.08을 반환한다. 범위 검증과 외삽을 구별해야 한다.

저장소 루트에서 다음 소스 시험 43개가 통과했다. 작성법 간 동등성, 질의와 연산의 결과 대조, 모델 원본 추적, 컨텍스트의 구독·확정 범위를 포함한다.

```sh
node --import tsx --test tests/operation.test.ts tests/operation-execution.test.ts \
  tests/modeling-source.test.ts tests/context-observation.test.ts \
  tests/context-transaction.test.ts tests/composition-functional.test.ts
```

<details>
<summary>기존 dist/core 공개 패키지로 CSV 집계, 레시피 원본 경로, 보간과 컨텍스트의 실패 조건 재현</summary>

```sh
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {z} from 'zod'
import {collection as c, inputs, field, math, compile, execute, lambda, partial, invoke} from 'everlight-engine/operation'
import {defineFeature, library} from 'everlight-engine/composition'
import {compileContexts, read, set} from 'everlight-engine/context'

const lines = readFileSync('docs/features/procedural-material/verification/result.csv','utf8').split('\n')
const selected = lines.filter(s => /^(raw|tone)-(8|9|10|11),/.test(s))
const keys = selected.map(s => s.split(',')[0])
assert.equal(new Set(keys).size,8)
const runs = selected.map(s => {
  const [name,,slope,rgb] = s.split(',')
  return {mode:name.split('-')[0], slope:+slope, rgb:+rgb}
})
assert.equal(runs.length,8)
const schema = {runs:z.array(z.strictObject({mode:z.string(),slope:z.number(),rgb:z.number()}))}
const source = inputs(schema).runs, by = {mode:field('mode')}
const avg = key => g => c.avg(g,field(key))
const op = c.groupBy(source, by, {n:c.count, rgb:avg('rgb'), slope:avg('slope')})
const plan = compile(op,{inputs:schema})
if (!plan.ok) throw plan.error
const result = execute(plan.value,{inputs:{runs}})
assert.deepEqual(result.value, [
  {mode:'raw',n:4,rgb:82.43465,slope:6.4884}, {mode:'tone',n:4,rgb:5.99175,slope:6.4884}
])
assert.throws(() => c.groupBy(source, by, {bad:g => math.add(avg('rgb')(g),1)}),
  e => e.data.code === 'operation.measure')

const ratio = z.number().min(0).max(1)
const lib = library({'finish@1':defineFeature(z.strictObject({coat:ratio}),
  ({coat}) => [{cover:coat},{cover:1-coat}],{sourcePath:() => ['coat']})})
const doc = coat => ({version:1,compose:[lib.use('finish@1',{coat})]})
const paths = []
lib.expand(doc(.75),(i,j,project,k,opts) => paths.push(['compose',i,'options',...project(['cover'],k,opts)]))
assert.deepEqual(paths,[['compose',0,'options','coat'],['compose',0,'options','coat']])
assert.deepEqual(lib.expandResult(doc(1.2)).error.path,paths[0])

const fn = partial(lambda(['a','b','w'],({a,b,w}) => math.blend(a,b,w)),.8,.2)
const s = {w:z.number()}, weight = inputs(s).w
const run = (expr,w) => execute(compile(expr,{inputs:s}).value,{inputs:{w}})
assert.equal(run(invoke(fn,weight),.5).value,.5)
assert.equal(run(invoke(fn,weight),1.2).error.code,'math.weight')
assert.ok(Math.abs(run(math.interpolate(.8,.2,weight),1.2).value-.08) < 1e-12)

const live = compileContexts({version:1,inputs:[{id:'rain',type:'number',min:0,max:1,default:0}],
  derived:[{id:'wetness',type:'number',value:read('rain')}]}).create()
const scope = live.open({id:'wall'}), events = []
scope.subscribe('wetness',v => events.push(v))
const pending = scope.preview([set('rain',.5)])
assert.deepEqual(events,[])
pending.commit()
assert.equal(scope.tryApply([set('rain',1.2)]).error.code,'context.range')
assert.deepEqual(events,[.5])
assert.equal(scope.read('wetness'),.5)
live.dispose()
console.log(result.value)
JS
```

</details>

이 예제의 `finish@1`은 경로 추적 시험용으로 등록했다. [별도 콘크리트 시험](verification/analysis.probe.mts#L310-L365)에서는 `wall@1`로 실제 재질을 전개하고 컨텍스트 값을 호스트에서 직접 연결해 제출 명령까지 확인했다. 02 Max에서 같은 원본 옵션을 둘 이상의 표면 채널에 반영하고, 값 변경과 구조 변경 각각에서 다시 실행된 연산을 비교할 수 있도록 인수 조건을 정해야 한다.
