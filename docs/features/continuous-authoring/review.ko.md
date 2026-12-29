# Continuous & Composable Authoring System 검토 기록

[기술 제안서](proposal.ko.md) · [인수 시험과 측정 방법](acceptance.ko.md) · [실행 명령](#tests) · [재현 코드](#probes)

2026-12-29 · Horizon `main` · HEAD `a3d2543556f7`과 당시 작업 폴더 · Node.js `v22.16.0`

**검토 의견은 조건부 채택이다.** 플레이 중인 A를 유지하면서 B에서 수정하는 흐름은 현행 월드·모델·편집기 기능을 조합해 출발할 수 있다. 가장 큰 공백은 **B가 무엇을 바꿨는지 A의 최신 선언에 대조하고, A의 현재 플레이 상태를 보존한 채 그 변경만 공개하는 절차**다. 미리보기, 승인, 원본 적용, 화면 표시를 각각 증명해야 한다.

<a id="findings"></a>

## 초안에서 수정한 판단

| 우선도 | 초안의 가정과 실패 사례 | 제안서에 반영한 조치 |
| --- | --- | --- |
| 차단 | §5, 8, 39의 복제 월드에서 곧바로 플레이할 수 있다고 읽힌다. 예측 사본은 뷰와 재개가 거부된다. 실행 사본은 구독자가 출력을 받는다. | [A 실험](#a)처럼 구분하고, 대화형 검토는 외부 효과를 차단한 별도 호스트에서만 연다. 차단을 입증하기 전에는 실행하지 않는다. |
| 차단 | §10, 11, 22의 복원과 합성을 섞으면 과거 체력을 덮어쓴다. 게임 정의가 달라진 상태에 원본 저장본을 그대로 복원하면 `snapshot.plan`이다. | 선언 세 판을 비교한다. 원본 변화는 현재 소유자의 편집 규약과 상태 조정으로 반영한다. 범용 이식은 지원한다고 가정하지 않는다. |
| 차단 | §22, 40의 변경 그룹에 여러 문서가 섞이면 앞 문서만 확정될 수 있다. Live 배치에는 공동 확정점이 없다. | 첫 적용은 한 소유자가 책임지는 묶음으로 제한한다. 공동 공개를 지원하지 못하면 적용 전에 전체 거절한다. |
| 높음 | §7, 26의 월드 이름과 세대가 별도 런타임에서 같았다. 상속한 값도 복원 환경에 따라 달라졌다. | 출처가 있는 논리 주소와 실행 주소를 따로 검증한다. 문맥을 따라갈지 고정할지 입력마다 정한다. |
| 높음 | §18의 선택과 영향 범위가 다르다. [B 실험](#b)에서 한쪽 판을 골라도 공유 폭을 바꾸면 반대편 부피까지 달라졌다. | 영향을 받는 모든 배치를 먼저 제시한다. 인스턴스 한정 요청으로 공통 원본을 고치는 일을 막는다. |
| 높음 | §19~21의 점진적 입력, 부분 계산, 문서 확정은 각자 다른 보장이다. §52에서는 격리와 원자성이 첫 실행보다 늦다. | P0에 권한·격리·취소·문서 단위 확정을 둔다. 부분 계산은 같은 판의 전체 평가와 대조한다. |
| 높음 | §6, 45~47의 불변 자원 공유율을 여러 호스트와 장치에 그대로 적용할 수 없다. | 실제 공유 가능한 범위별로 중복과 추가 할당을 센다. 스냅샷과 Undo가 잡고 있는 비용도 분리한다. |
| 보완 | §24~32, 42~44에서 클릭 당시 근거가 빠지거나 기록이 순환 버퍼에서 사라질 수 있다. | 표시 프레임과 권한 범위를 고정하고, 원래 표시·현재 해석·누락된 증거를 함께 남긴다. |
| 보완 | §48~51, 58의 함수 이름·헌법 문구를 확정하면 이미 있는 책임까지 다시 정의하게 된다. | 함수 후보를 기존 공개 경로와 연결했다. 새 명령 이름, 저장 형식, 헌법 반영은 미확정으로 둔다. |

<a id="inventory"></a>

## 코드에서 확인한 경계

저장소의 [조회 규칙](../../../rules/engine-usage/README.md)에 따라 가이드와 발행된 API 색인을 먼저 조회했다. `describe api`가 반환한 프로젝트 색인 `dist/core/api.json`은 형식 3이었다. 아래 판단은 현재 소스와 해당 시험을 함께 읽은 결과다. 명칭이 유사한 제안서나 검색 결과가 없는 사실만으로 지원 여부를 판정하지 않았다.

| 영역 | 현행 근거와 사용 가능한 범위 | 추가 검증 또는 설계 |
| --- | --- | --- |
| 실행 사본 | [WorldPlan](../../../packages/engine/src/worlds/plan.ts)에서 실행을 따로 열 수 있다. [복원과 예측](../../../packages/engine/src/worlds/runtime.ts#L244), [출력 처리](../../../packages/engine/src/worlds/instance.ts#L77), [관리 명령](../../../packages/engine/src/worlds/manager.ts#L20)은 실행 모드와 수명을 관리한다. | `restore`는 저장된 모드를 유지한다. 예측 저장본을 복원해도 일반 실행으로 승격되지 않는다. [예측 시험](../../../tests/multi-world-fork.test.ts) |
| 선언형 분기 | [snapshot.capture/restore](../../../packages/engine/src/declaration/snapshot.ts)와 [실행기](../../../packages/engine/src/declaration/operations.ts#L323)가 있다. 시드 생략은 난수 흐름 유지, 명시는 이후 추첨 재시작이다. [deriveWorld](../../../packages/engine/src/worlds/definition.ts#L151)는 시계·실행 정책의 파생 출처를 남긴다. | 사용자가 수정한 선언의 공통 조상, 여러 번의 합성, 논리 엔티티 계보는 이 정보만으로 결정할 수 없다. |
| 저장 가능 범위 | [월드 저장](../../../packages/engine/src/worlds/instance.ts#L293)은 시뮬레이션·장면·시계·재정의한 컨텍스트·대기 이벤트 등을 담는다. [검증](../../../packages/engine/src/worlds/snapshot.ts#L61)은 외부 프로세서와 사용자 대수를 제한하며 [내장 수집기](../../../packages/engine/src/worlds/processors.ts)는 구분한다. [게임 대조](../../../packages/engine/src/composition/snapshot.ts#L96)는 같은 게임을 요구한다. | 호스트 입력 대기, 별도 실행 세션, GPU 내부 상태에 각각 지원 판정이 필요하다. [GAS 반례](#c)와 [호스트 입력 시험](../../../tests/multi-world-hosted-input.test.ts)을 함께 본다. |
| 비교와 실제 편집 | [diffWorlds](../../../packages/engine/src/worlds/diff.ts)와 [runtime.diff](../../../packages/engine/src/declaration/tools.ts#L12)는 각각 스냅샷과 정규화한 선언의 경로 차이를 반환한다. 기본 상한은 128건이다. [설정 적용](../../../packages/engine/src/declaration/reconcile.ts)은 [스키마](../../../packages/engine/src/declaration/schema.ts)가 허용한 인스턴스 상태와 시계를 다룬다. | 배열 위치가 같은 두 값의 논리적 동일성은 확인해 주지 않는다. `truncated` 결과는 승인·합성의 입력에서 제외한다. |
| Live Runtime | [공개 진입점](../../../packages/engine/src/live/index.ts), [요청 종류](../../../packages/engine/src/live/schema.ts), [세션](../../../packages/engine/src/live/session.ts#L276)은 소유자 세대, 권한, 순서, 변경 번호와 영수증을 관리한다. [worlds](../../../packages/engine/src/live/worlds.ts)는 설정과 허용한 명령을, [game](../../../packages/engine/src/live/game.ts#L147)은 허용한 함수 교체와 이력을 처리한다. | 단일 게임의 [호환 함수 교체와 상태 유지](../../../tests/live-runtime/functions.test.ts)를 관리 월드 전체의 임의 구조 변경으로 확장해 해석할 수 없다. [구조 편집](../../../packages/engine/src/composition/structure.ts#L449)에는 재연결과 호환성 검사가 따른다. |
| 점진적 저작 | [Progressive Composition](../../../packages/engine/src/progressive/types.ts)과 [실행](../../../packages/engine/src/progressive/run.ts#L168)은 입력·후보·확정·폐기를 분리한다. [Live 연결](../../../packages/engine/src/live/progress.ts)과 [모델·UI 시험](../../../tests/live-runtime/progressive.test.ts)에서 이력을 검증한다. | 초안의 ‘Progressive IR’은 변경 전파 요구를 가리킨다. 전체 엔진에 공통인 증분 편집기가 확인된 것은 아니다. [Progressive JSON](../../ideas/progressive-json/README.md)도 별도 주제다. |
| 모델과 출처 | [인자와 영향 집합](../../../packages/engine/src/modeling/request.ts#L125), [면 선택](../../../packages/engine/src/modeling/artifact.ts#L215), [표면 주소](../../../packages/engine/src/modeling/repick.ts#L143), [프로젝트 재선택](../../../packages/engine/src/modeling/project-document.ts#L653), [부분 계산 대조](../../../tests/modeling-partial.test.ts)가 있다. | 구형 면, 분할·삭제·가림, 다른 분기까지 이어지는 원본 대응은 후보와 근거를 보존해야 한다. [문서 공개와 표시 구분](../../../tests/modeling-document.test.ts)도 이어받는다. |
| 참조와 관측 | [엔티티 세대](../../../packages/engine/src/composition/simulation.ts#L769), [월드 핸들 검사](../../../packages/engine/src/worlds/runtime.ts#L62), [장면 배치](../../../packages/engine/src/worlds/placements.ts), [참조 오류 위치](../../../packages/engine/src/composition/reference-report.ts), [허용 필드 고정](../../../packages/engine/src/observation/index.ts#L43)을 사용한다. | 각 식별자의 적용 범위가 다르다. 일반 피드백 주소와 월드 간 재해석에는 원본 생성 이력과 소유자별 변환이 필요하다. |
| 편집기와 컨텍스트 | [공간 배치](../../../packages/cli/src/layout.ts), [고정·따르기](../../../packages/editor/src/model/canvases.ts#L343), [선택 범위](../../../packages/editor/src/model/editor.ts#L625), [독립 플레이와 다시 시작](../../../packages/editor/src/host/sessions.ts), [문서 판 검사](../../../packages/editor/src/model/edit.ts#L91)가 있다. [Reactive Context](../../../packages/engine/src/context/runtime.ts#L154)는 트리 아래 후보와 공개를 관리한다. | 현재 문서·선택 키와 부모 상속만으로 분기 간 선택을 동기화할 수 없다. [월드 뷰포트](../world-rendering-viewport/contract.ko.md)는 02 설계로 참조한다. |
| 자원 | [뷰](../../../packages/engine/src/worlds/views.ts#L52)마다 표면을 두고 한 런타임의 [대여 풀](../../../packages/engine/src/context/resources.ts#L119)은 `[binding.key, id]`로 합친다. 렌더러의 [공유 범위·충돌](../../../packages/rendering/src/host/shared.ts#L46), [저장소](../../../packages/rendering/src/host/storage.ts), [장면 표](../../../packages/rendering/src/scene/pack.ts)가 따로 있다. | 이름 공유는 불변성이나 COW를 보장하지 않는다. 다른 런타임에서 같은 판을 쓸 때는 공통 로더 뒤의 버전별 소유와 장치 호환성을 검증한다. |
| 합성과 실행 | [Operation](../../../packages/engine/src/operation/index.ts)은 순수 계산, [Execution](../../../packages/engine/src/execution/types.ts)은 시계·읽기 방식·작업·효과를 표현한다. [월드 스케줄러](../../../packages/engine/src/worlds/scheduler.ts)는 완결된 스텝 경계에서 예산을 검사한다. [자산 의존성](../../../packages/engine/src/observation/assets.ts)은 판과 시간 범위를 전달한다. | [D 실험](#d)처럼 판정식을 재사용한다. 장치 선점이나 서로 다른 편집기 소유자의 동시 확정은 별도 문제다. |
| 권한과 도구 | [계획 승인](../../../packages/engine/src/interface/approval.ts), [공개 투영](../../../packages/engine/src/interface/projection.ts), [마커 선택](../../../packages/engine/src/interface/spatial.ts), [Live CLI](../../../packages/cli/src/live.ts#L22), [월드 CLI](../../../packages/cli/src/live-world.ts#L100)가 있다. | 기존 승인은 특정 행동과 값에 결부된다. 변경 집합과 의존 판을 승인에 결부하는 확장이 필요하다. Live 명령은 로컬 도구 전용으로 분리되어 있다. |
| 진단 | [컨텍스트 trace](../../../packages/engine/src/context/runtime.ts#L344)는 현재 의존성을, [telemetry와 explainCause](../../../packages/engine/src/composition/simulation.ts#L813)는 기록된 실행을 다룬다. [월드 프로필](../../../packages/engine/src/worlds/profile.ts)은 추적 128건과 시간 종류별 256표본을 보유한다. | 이벤트와 프레임의 장기 상관관계는 별도 수집해야 한다. 저장된 순서와 실제 원인 연결의 강도를 표시한다. |

<a id="tests"></a>

## 기존 기능 실행 결과

저장소 루트에서 zsh로 실행했다. 작업 폴더에 기존 수정과 미추적 파일이 있었다. 발행된 색인을 다시 만들거나 다른 작업을 재설정하지 않았다.

| 순서 | 선택한 시험 | 파일 | 통과 / 전체 |
| --- | --- | ---: | ---: |
| 1 | 스냅샷·예측·장면·선언 변경·호스트 입력 | 6 | 38 / 38 |
| 2 | 점진적 합성·모델의 영향과 선택·Live 문서·함수·영수증 | 11 | 82 / 82 |
| 3 | 컨텍스트·승인·마커·참조·연산·캔버스·패널·CLI | 11 | 73 / 73 |
| 4 | 렌더 호스트·그룹·스케줄 모의 시험 | 3 | 75 / 75 |
| 5 | 자산 의존성·GAS 체크포인트·호스트 캡처·시계·복원 | 8 | 70 / 70 |
| 6 | 로컬 전송과 진행 중 재접속 | 2 | 9 / 9 |
| **합계** | 실패·취소·건너뜀·TODO 각 0건 | **41** | **347 / 347** |

```sh
node --import tsx packages/cli/src/main.ts find guide 'world snapshot' --limit 3
node --import tsx packages/cli/src/main.ts get api
node --import tsx packages/cli/src/main.ts get api --module composition
node --import tsx packages/cli/src/main.ts describe api compileWorlds,compileContexts,restoreGame
node --import tsx packages/cli/src/main.ts find example --api 'everlight-engine/worlds#compileWorlds' --limit 2
```

```sh
node --import tsx --test --test-concurrency=2 --test-reporter=tap tests/multi-world-{snapshot,fork,scenes,declaration-reconcile,declaration-operations,hosted-input}.test.ts
node --import tsx --test --test-concurrency=2 --test-reporter=tap tests/{progressive,progressive-model,modeling-document,modeling-edit,modeling-partial,modeling-authoring2-faces}.test.ts tests/live-runtime/{game,functions,session,documents,progressive}.test.ts
node --import tsx --test --test-concurrency=2 --test-reporter=tap tests/{context-scope,context-transaction,interface-approval,interface-spatial,composition-reference-report,operation-execution}.test.ts packages/editor/tests/{canvases,panel-sessions,public-panel}.test.ts packages/cli/tests/{workspace,live-world}.test.ts
node --import tsx --test --test-concurrency=2 --test-reporter=tap packages/rendering/tests/{host,group,schedule}.test.ts
node --import tsx --test --test-concurrency=2 --test-reporter=tap tests/{cinematic/observe-assets,gameplay/checkpoint,world-hosting-capture,multi-world-scheduler,multi-world-manager,context-observation,multi-world-execution-restore,execution-clock}.test.ts
node --import tsx --test --test-concurrency=1 --test-reporter=tap tests/live-runtime/{transports,progressive-transports}.mjs
```

이 결과는 **현행 기능의 회귀 근거**다. 전체 저장소 빌드·타입 검사·전체 회귀, 실제 에디터 조작, WebGPU·WebGL 2 실기, 메모리·프레임 비용과 [신규 인수 시험](acceptance.ko.md)은 수행하지 않았다.

<a id="probes"></a>

## 다섯 가지 재현 실험

아래 블록은 각각 저장소 루트에서 독립 실행한다. A~C는 현행 동작을, D는 현행 연산으로 표현한 제안의 일부를 검증한다. [E](#e)는 실제 게임 규칙에서 선택한 변경을 적용하고 되돌린다. 외부 서비스에 요청을 보내지 않는다.

<a id="a"></a>

### A. 같은 저장본을 예측과 실행에 각각 열기

A는 계속 진행하고, 실행 사본 B와 예측 사본에만 피해를 줬다. 체력은 A 100, B 95, 예측 95였다. 예측 출력 1건은 `requests`에 남았고, 구독자 호출은 A 0회, B 1회였다. A와 B의 차이에는 `simulation.base[0]`과 `simulation.causes[0]`가 포함됐다. 두 값 모두 저작 변경으로 가져오면 안 된다.

별도 런타임에 같은 이름으로 복원한 핸들은 값이 같았지만 다른 런타임의 핸들로 읽으면 `world.stale`이었다. 원본 실행에 상속된 `ja`는 새 실행에서 `ko`였다. [월드 컨텍스트 저장](../../../packages/engine/src/worlds/contexts.ts#L31)은 자체 재정의값만 기록한다. 같은 런타임에서 두 뷰가 에셋 한 개를 읽을 때 로더는 한 번, 다른 런타임의 뷰까지 열면 누적 두 번 호출됐다. 이 수치는 호스트 호출 횟수다. 실제 메모리 중복량을 나타내지 않는다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { game, entity, component, when, event, increment, emit, ref } from 'everlight-engine/composition'
import { compileWorlds, diffWorlds } from 'everlight-engine/worlds'
import { set } from './packages/engine/src/context/index.ts'

const project = (hp) => compileWorlds({
  version: 1,
  contexts: { version: 1, inputs: [{ id: 'lang', type: 'string', default: 'ko' }] },
  definitions: [{ id: 'room', assets: ['door'], game: game(
    entity('Hero', component('hp', hp),
      when(event('hit'), increment('hp', -5), emit('out', 1)))) }]
})
const plan = project(100)
let loads = 0, releases = 0
const load = async () => ({ value: { n: ++loads }, release: () => releases++ })
const a = plan.create({ load }), b = plan.create({ load }), other = project(120).create()
const view = { id: 'front', camera: 'eye', target: 'display', assets: ['door'] }
const mount = () => ({ draw() {}, dispose() {} })
try {
  a.applyContext([set('lang', 'ja')])
  const main = a.instantiate('room', 'A', 7)
  a.start(main)
  const base = a.snapshot(main)
  const test = a.fork(base, 'test')
  await assert.rejects(a.openView(test, view, mount), /world.isolated/)
  const copy = a.restore(base, 'B'), fresh = b.restore(base, 'A')
  assert.deepEqual(main, fresh)
  assert.throws(() => b.inspect(main), /world.stale/)
  assert.throws(() => other.restore(base, 'changed'), /snapshot.plan/)
  const langs = [a.inspectContext('lang', main).value, b.inspectContext('lang', fresh).value]
  assert.deepEqual(langs, ['ja', 'ko'])
  const count = [0, 0]
  a.subscribe(main, () => count[0]++)
  a.subscribe(copy, () => count[1]++)
  a.post(test, 'hit')
  a.step(test)
  assert.equal(a.requests(test).length, 1)
  assert.deepEqual(count, [0, 0])
  a.post(copy, 'hit')
  a.advance(1 / 30)
  assert.deepEqual(count, [0, 1])
  const hp = [main, copy, test].map(h => a.read(h, ref('Hero', 'hp')))
  assert.deepEqual(hp, [100, 95, 95])
  assert.ok(a.inspect(main).steps > 0)
  const diff = diffWorlds(a.snapshot(main), a.snapshot(copy))
  assert.ok(diff.changes.some(x => x.before === 100 && x.after === 95))
  await a.openView(main, view, mount)
  await a.openView(copy, view, mount)
  assert.equal(loads, 1)
  await b.openView(fresh, view, mount)
  assert.equal(loads, 2)
  a.dispose(copy)
  assert.equal(releases, 0)
  a.dispose(main)
  assert.equal(releases, 1)
  console.log({ hp, count, langs, loads, paths: diff.changes.map(x => x.path) })
} finally {
  a.close()
  b.close()
  other.close()
}
assert.equal(releases, 2)
JS
```

<a id="b"></a>

### B. 선택한 부품의 영향 범위와 실행 중 바뀌는 값

[장갑판 원본](../../../examples/procedural-modeling/armor.ts)에서 `port`를 통해 찾은 폭을 8 m에서 10 m로 바꾸면 `starboard`의 부피도 192 m³에서 240 m³가 됐다. 대상 범위를 임의로 줄이면 `model.affects`, 다른 소유자에게 넘기면 `model.stale`이다. 이어 별개인 관리 월드에서 피해 10을 주면 `[선언 판, 체력]`은 `[0, 100] → [0, 90]`이었다. 선언 판으로 현재 체력을 판단할 수 없다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { armorSource } from './examples/procedural-modeling/armor.ts'
import { openModelSource, inspectModelArguments, proposeModelEdit,
  applyModelRequests, solidVolume } from 'everlight-engine/modeling'
import { createLiveWorlds } from 'everlight-engine/live'
import { world, event, sequence } from 'everlight-engine'

const take = r => { assert.equal(r.ok, true, JSON.stringify(r.error)); return r.value }
const base = take(openModelSource(armorSource('edited', 8)))
const arg = inspectModelArguments(base, 'port').find(a => a.call === 'plate' && a.field === 'width')
const a = { scope: { id: 'A/armor', generation: 1 } }
const b = { scope: { id: 'B/armor', generation: 1 } }
const edit = proposeModelEdit(base.plan, b.scope, arg, 10)
assert.deepEqual(edit.affects, ['port', 'starboard'])
assert.equal(applyModelRequests(base, a, edit).error.code, 'model.stale')
const partial = { ...edit, affects: ['port'] }
assert.equal(applyModelRequests(base, b, partial).error.code, 'model.affects')
const next = take(applyModelRequests(base, b, edit)).model
const volumes = [base, next].map(m => solidVolume(m.parts.find(p => p.id === 'starboard').solid))
assert.deepEqual(volumes, [192, 240])
const worlds = createLiveWorlds()
try {
  const h = world.ref('game', 1)
  const row = () => [worlds.observe().revision, worlds.observe().worlds[0].values['Hero.hp']]
  const before = row()
  worlds.execute({ operation: sequence(world.pause(h), event.post(h, 'damage', 10), world.step(h, 1)) })
  const after = row()
  assert.deepEqual([before, after], [[0, 100], [0, 90]])
  console.log({ affects: edit.affects, volumes, before, after })
} finally {
  worlds.close()
}
JS
```

<a id="c"></a>

### C. 같은 GAS 선언을 두 저장 경로에 넣기

[Gameplay가 등록하는 프로세서](../../../packages/engine/src/gameplay/abilities/link.ts#L90)를 같은 옵션으로 연결했다. 게임 단독 저장·복원은 같았다. 월드 저장은 `world.unsupported Gameplay composition-v1`로 거절됐고 원본은 `running`이었다. 따라서 전투 예제의 첫 검증은 순수 체력 규칙으로 수행하고, GAS 월드의 체크포인트·참조·활성 효과 보존은 별도 지원 판정으로 남긴다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { compileGame } from 'everlight-engine/composition'
import { compileWorlds } from 'everlight-engine/worlds'
import { gameplay, AbilityRuntime } from './packages/engine/src/gameplay/index.ts'

const source = gameplay({
  definitions: [{ schemaVersion: 1, kind: 'AttributeSet', id: 'Stats',
    data: { attributes: [{ id: 'Health', base: 100, min: 0 }] } }],
  actors: [{ id: 'Hero', attributes: ['Stats'] }], random: 'simulation'
})
const options = { processors: [AbilityRuntime.processor()] }
const game = compileGame(source, options)
const run = game.create()
const saved = run.snapshot()
const another = game.restore(saved)
assert.deepEqual(another.snapshot(), saved)
run.dispose()
another.dispose()
const w = compileWorlds({ version: 1, definitions: [{ id: 'combat', game: source }] }, options).create()
try {
  const h = w.instantiate('combat', 'A')
  w.start(h)
  assert.throws(() => w.snapshot(h), e => {
    console.log(e.data.code, e.data.context.system, e.data.context.missing)
    return e.data.code === 'world.unsupported' && e.data.context.system === 'Gameplay'
  })
  assert.equal(w.inspect(h).status, 'running')
} finally {
  w.close()
}
JS
```

<a id="d"></a>

### D. 기존 함수로 동일 속성의 세 판 비교하기

미터를 정수 밀리미터로 정규화한 뒤 세 값의 조합 27개를 독립 JS 비교식과 대조했다. 선언한 필터와 비교식은 같은 6개 충돌을 골랐다. 원본이 2400을 유지하면 충돌 0건, 3000으로 바뀌면 `entrance.width`가 충돌한다. 이 연산은 이미 대응시킨 스칼라 값만 받는다. 대상 식별, 삭제·재생성, 의존성, 상태 조정과 확정은 시험 범위 밖이다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { collection, compare, compile, execute, field, inputs, logic } from 'everlight-engine/operation'

const schemas = { rows: z.array(z.strictObject({
  key: z.string(), base: z.int(), source: z.int(), target: z.int()
})) }
const { rows } = inputs(schemas)
const same = (x, y) => compare.equals(field(x), field(y))
const changed = logic.not(same('source', 'base'))
const needed = collection.filter(rows, logic.and(changed, logic.not(same('source', 'target'))))
const conflicts = collection.filter(needed, logic.not(same('target', 'base')))
const keys = collection.map(conflicts, field('key'))
const plan = compile(keys, { inputs: schemas })
assert.ok(plan.ok)
const check = data => {
  const result = execute(plan.value, { inputs: { rows: data } })
  assert.ok(result.ok)
  assert.deepEqual(result.value, data.filter(r =>
    r.source !== r.base && r.target !== r.base && r.source !== r.target).map(r => r.key))
  return result.value
}
const values = [2400, 3000, 4800]
const cases = values.flatMap(base => values.flatMap(source => values.map(target =>
  ({ key: [base, source, target].join('/'), base, source, target }))))
assert.equal(check(cases).length, 6)
assert.deepEqual(check([{ key: 'entrance.width', base: 2400, source: 4800, target: 2400 }]), [])
console.log(check([{ key: 'entrance.width', base: 2400, source: 4800, target: 3000 }]))
JS
```

<a id="e"></a>

### E. 사본에서 바꾼 동관과 서관 중 동관 폭만 가져오기

[게임 소유자 연결](../../../packages/engine/src/live/game.ts#L136)과 [게임 체크포인트](../../../packages/engine/src/composition/simulation.ts#L402)를 사용했다. 게임 하나를 A와 B에서 각각 실행한다. A에서는 시간을 진행하고 피해 10을 받은 뒤 열쇠를 얻었다. B에서는 두 폭을 바꾸고 운반대를 밀었다. A의 함수 표에서 **동관에 해당하는 인자만** 기대값을 검사해 교체했다. 각 시도는 폭 3000 mm의 운반대가 통과 조건을 만족할 때만 누적 횟수를 올린다.

| A에서 밀어 본 시점 | 체력 | 열쇠 | 동관 폭 mm | 서관 폭 mm | 누적 통과 횟수 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 변경 전 | 90 | 1 | 2400 | 2400 | 0 |
| 동관만 적용 | 90 | 1 | 4800 | 2400 | 1 |
| Undo | 90 | 1 | 2400 | 2400 | 1 |
| Redo | 90 | 1 | 4800 | 2400 | 2 |

**판정 범위** — B의 체력 100·열쇠 0·서관 폭 4000과 과거의 통과 기록은 A에 복사되지 않았다. 한 게임 소유자가 허용한 함수 인자 편집과 되돌리기에서 성립한다. 대상 경로 선택과 기준값 검사는 아래 시험 코드가 직접 명시했다. 자동 병합·권한 위임·월드 호스트 연결·3D 메시·충돌·렌더링은 여기서 검증하지 않았다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { add, atLeast, compileGame, component, derive, entity, event, functions, game,
  guard, increment, invoke, lambda, partial, payload, ref, when } from 'everlight-engine/composition'
import { bindLiveGame } from 'everlight-engine/live'

const opening = lambda(['width', 'offset'], ({ width, offset }) => add(width, offset))
const plan = compileGame(game(
  functions({ east: partial(opening, 2400), west: partial(opening, 2400) }),
  entity('Hall', component('hp', 100), component('keys', 0), component('passed', 0),
    derive('eastWidth', invoke('east', 0)), derive('westWidth', invoke('west', 0)),
    when(event('hit'), increment('hp', -10)),
    when(event('takeKey'), increment('keys', 1)),
    when(event('push'), guard(atLeast(ref('eastWidth'), payload()), increment('passed', 1))))
))
const policy = {
  functions: ['east', 'west'], states: {},
  events: { hit: { min: 1, max: 1 }, takeKey: { min: 1, max: 1 }, push: { min: 1, max: 6000 } },
  observe: s => ({ row: ['hp', 'keys', 'eastWidth', 'westWidth', 'passed']
    .map(k => s.read(ref('Hall', k))) })
}
const a = bindLiveGame('A', plan.create({ seed: 7 }), policy)
const b = bindLiveGame('B', plan.restore(a.checkpoint()), policy)
const send = (owner, id, value = 1) => owner.execute({ operation: { kind: 'event', id, value } })
const path = name => '/functions/' + name + '/bound/width'
const replace = (name, value) => ({ op: 'replace', path: path(name), value })
try {
  a.execute({ operation: { kind: 'advance', tick: 2000000 } })
  send(a, 'hit')
  send(a, 'takeKey')
  send(a, 'push', 3000)
  b.apply({ baseRevision: 0, patch: [replace('east', 4800), replace('west', 4000)] })
  send(b, 'push', 3000)
  assert.deepEqual(b.observe().row, [100, 0, 4800, 4000, 1])
  const before = a.observe().row
  assert.deepEqual(before, [90, 1, 2400, 2400, 0])
  const east = b.query({ source: { path: path('east') } }).value
  a.apply({ baseRevision: 0, patch: [
    { op: 'test', path: path('east'), value: 2400 }, replace('east', east)
  ] })
  send(a, 'push', 3000)
  const after = a.observe().row
  assert.deepEqual(after, [90, 1, 4800, 2400, 1])
  a.apply({ baseRevision: 1, history: 'undo' })
  send(a, 'push', 3000)
  const undo = a.observe().row
  assert.deepEqual(undo, [90, 1, 2400, 2400, 1])
  a.apply({ baseRevision: 2, history: 'redo' })
  send(a, 'push', 3000)
  const redo = a.observe().row
  assert.deepEqual(redo, [90, 1, 4800, 2400, 2])
  assert.equal(a.observe().tick, 2000000)
  console.log({ before, after, undo, redo })
} finally {
  b.close()
  a.close()
}
JS
```
