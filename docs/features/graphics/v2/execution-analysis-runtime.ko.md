# Graphics v2 01 Ultra · 월드 변경부터 GPU 시간 귀속까지

[전체 분석](execution-analysis.ko.md) · [문제 04·05·10 및 기술 T1·T6·T7](execution-proposal.ko.md#problems) · [비교 조건](execution-validation.ko.md#native)

기준은 `main`의 `a5979b3c`와 데모 판 `44408579`다. 데모 파일명은 후자의 `examples/rendering/demos/` 기준이다. 현재 엔진은 이미 불필요한 패스를 제거하고, 일부 결과를 재사용하고, 바뀐 데이터만 전송한다. **변경된 한 행을 알아내기 위해 전체 배열을 다시 읽는 비용**과 **두 뷰의 실행을 첫 뷰의 보고서로 설명하는 문제**가 남는다.

## 1. 문제가 드러나는 두 경로

| 경로 | 현재 실행 | 보존할 경계 |
| --- | --- | --- |
| 갤러리 D09·D19·D20 | `life/upland.ts:116–199`는 매 틱 배치를 만든다. `expedition/index.ts:84–151`은 고정 배치와 상세 배치를 준비하고 매 틱 복사한 뒤 차량·파문 또는 항구의 움직임을 추가한다. `scene.ts:123–194`의 `publication()`은 같은 위치의 항목을 참조나 ID와 JSON으로 비교해 이전 객체를 살린다. | 원래 배열을 그대로 쓰는 경우에도 비교와 목록 생성 비용이 들 수 있다. 정적·동적 집합을 생산 단계에서 나눠 변경 ID를 제공하고, 월드를 고정했을 때의 CPU 차이를 전부 패킹 비용으로 해석하지 않는다. |
| 갤러리 D04 | `light.ts:120`의 두 번째 카메라를 `player.ts:45–149`가 같은 월드에 연결한다. 재구축이 없으면 A에만 새 월드를 보내고 두 카메라를 갱신한다. 그룹 제출 후 프로파일러에 반환하는 `report`는 `views[0].inspect()`다. | 호출 순서를 바꿔도 A가 첫 배열 원소다. 공유 작업·A·B의 완료를 따로 추적한다. 화면 합계는 FHD에서는 960×1080 두 개, 4K UHD에서는 1920×2160 두 개로 검증한다. |
| 공용 월드 게시 | [createWorldBinding](../../../../packages/rendering/src/integration/binding.ts#L146)은 같은 커밋에서 숫자와 격자를 읽고 판을 고정한다. [openPresentation](../../../../packages/rendering/src/integration/presentation.ts#L125)은 추출한 장면의 세대·틱·시각을 확인하고 [각 뷰에 같은 판을 설치](../../../../packages/rendering/src/integration/presentation.ts#L215)한다. | `ExtractedScene.revisions`는 출처를 보존한다. 어느 행과 어느 공간이 바뀌었는지 별도 근거가 필요하다. 갤러리의 직접 `view.update`와 이 경로가 같은 변경 해석을 사용해야 한다. |

<a id="change"></a>
## 2. T1 · 기존 렌더 그래프에서 변경과 수요를 연결하는 법

1. [`render.define`](../../../../packages/rendering/src/ir/compose.ts#L130)으로 합성한 문서는 다시 `define`에 넣을 수 있다. `override`·`remove`·[`extend`](../../../../packages/rendering/src/ir/compose.ts#L385) 뒤에도 읽기·쓰기와 부수 효과를 검증한다. [`compilePlan`](../../../../packages/rendering/src/compile/plan.ts#L60)은 장치 역량과 문서의 정규화된 내용으로 계획을 저장한다. 계획 해시 하나를 결과 캐시 키로 재사용하면 같은 계획의 다른 월드가 충돌한다.
2. [`findLive`](../../../../packages/rendering/src/compile/plan.ts#L783)는 표시·읽어오기·효과와 외부 및 뷰 밖 영속 자원에 대한 마지막 쓰기에서 출발한다. 읽은 작성자, 이전 프레임 및 수정 전 내용까지 따라간다. [`factsOf`](../../../../packages/rendering/src/compile/facts.ts#L43)는 패스 입력·깊이·쓰기·사이클·분할을 계획별로 보존한다. 이 간선에 표본 범위와 영향 범위를 붙일 수 있다.
3. [`frameDemand`와 `schedulePhase`](../../../../packages/rendering/src/compile/schedule.ts#L82)는 수요 조사와 실행 단계를 분리한다. [`isDue`·`spreadDemand`](../../../../packages/rendering/src/compile/schedule.ts#L499)는 실행 중인 독자에서 `onDemand` 생산자를 역추적하고 입력·레버·외부 자원의 판과 예정된 쓰기를 검사한다. 외부 작성자가 매 프레임 실행되면 대상 자원의 일부만 바뀌어도 사이클 전체가 낡은 것으로 판정될 수 있다.
4. [기존 시험](../../../../packages/rendering/tests/schedule.test.ts#L226)에서 태양 입력과 반사 사용을 `(1,꺼짐) → (1,켬) → (1,켬) → (2,켬)`으로 바꾸면 수집·필터·반사의 실행 수는 `0 → 3 → 1 → 3`이다. 이 경로에는 한 타일만 바뀌는 입력을 구별할 정보가 없다. [`cycle.parts`](../../../../packages/rendering/tests/schedule.test.ts#L588)는 분할 순서를 나타낸다. 변경 영역이나 가시 범위는 별도로 구해야 한다.

**합성 후보** · 패스의 기존 읽기·쓰기 선언을 유지한다. 자원 좌표계, 영역 변환, 표본 반경, 시간 의존성, 영향을 모르는 경우를 타입과 스키마로 표현한다. 경계가 알려진 식은 컴파일러가 범위를 유도하고 직접 작성한 불투명 셰이더에는 전체 범위를 준다. 아래 식의 결과도 같은 좌표계·판본을 가진 영역 집합으로 반환해 연쇄 합성과 합집합에 재사용한다.

`변경(출력) = 직접 변경 ∪ 각 입력의 변경을 출력으로 보낸 영역`

`수요(입력) = 각 소비자의 수요를 원본 좌표로 옮기고 필터 이웃까지 넓힌 영역의 합집합`

`실행(출력) = 수요(출력) − (이전에 유효한 영역 − 변경(출력))`

이동은 이전·새 경계 모두, 삭제는 이전 경계, 화면 밖의 편집은 다음 수요까지 무효 표시를 유지한다. 그림자와 반사는 카메라와 다른 소비자다. 초기화·이력 회전·외부 쓰기·페이지 요청은 별도 효과로 남긴다. 동일한 입력에서 `scheduleFrame`의 결과가 재현되도록 판정은 순수 함수로, 저장·전송·승인은 호스트 효과로 둔다.

<a id="sync"></a>
## 3. T6 · 04의 비용을 검증, 패킹, 전송으로 분리하기

| 현재 함수 | 이미 생략하는 작업 | 남은 비용과 확장 후보 |
| --- | --- | --- |
| [`view.update`](../../../../packages/rendering/src/host/view.ts#L535)와 [`check`](../../../../packages/rendering/src/host/view.ts#L338) | 문서가 그대로면 같은 월드 ID의 변경에 기존 계획을 쓴다. [`validateWorld`](../../../../packages/rendering/src/scene/validate.ts#L189)는 이미 검사한 항목의 일부 수치 검사를 생략한다. | 카메라만 바꿔도 `check`에서 월드를 검사한다. 중복 ID와 메시·표면 참조를 목록 전체에서 다시 확인한다. 승인된 같은 입력을 가리킬 때만 검증 결과를 재사용하고 새 판은 변경 ID와 그 역참조를 함께 검사한다. |
| [`checkMaterials`](../../../../packages/rendering/src/host/view.ts#L255)와 [`createSceneProbe`](../../../../packages/rendering/src/host/scene.ts#L50) | 별도 상태로 새 입력을 미리 검사한다. 계획·월드 ID·태양 제외 광원 수·네 배열 원소의 동일성이 맞으면 제한된 패킹 결과를 재사용한다. | 참조 한 개만 바뀌어도 기존 비교가 실패한다. 프로그램 집합, 배치 수·용량과 이동을 구분한다. 사용자 입력 함수나 광원 값까지 묶어서 생략하면 거부된 판이 실제 상태를 오염시킬 수 있다. |
| [`ScenePack.sync`](../../../../packages/rendering/src/scene/pack.ts#L628)와 [`apply`](../../../../packages/rendering/src/scene/pack.ts#L509) | 월드별 팩, [ID별 슬롯](../../../../packages/rendering/src/scene/pack.ts#L740), 같은 참조 건너뛰기, [이동 전후 경계 및 정지 처리](../../../../packages/rendering/src/scene/pack.ts#L379)가 있다. | 새 판에서 슬롯 존재와 변경을 찾고 모든 표면과 광원을 다시 패킹한다. 변경 ID로 슬롯을 직접 찾아 갱신한다. 메시 교체·비대칭 반전·알파 경계·텍스처 도착에는 관련 배치와 그림자도 갱신한다. |
| [`Table.put/flush`](../../../../packages/rendering/src/scene/table.ts#L104)와 [`ScenePack.flush`](../../../../packages/rendering/src/scene/pack.ts#L657) | 단어 비교 후 변경 행만 표시하고 틈이 256바이트 이하이면 합쳐 보낸다. 새 저장 세대에서는 전체를 다시 쓴다. | 변경된 순수 바이트와 틈을 포함한 전송량을 분리한다. 장치 손실·용량 증가 시 복구 비용을 따로 센다. WebGPU와 WebGL 2 모두 이 앞단의 검증·슬롯·범위 계산을 공유한다. |

### 한 행 이동과 되감기의 재현 결과

`validateWorld → ScenePack.sync → flush`를 직접 호출했다. 숫자 인덱스 조회 횟수는 배열에 설치한 읽기 관찰기로, 바이트는 가상 전송 대상의 `writeBuffer` 인수로 셌다. 뷰의 사전 검사나 실기 드라이버는 포함하지 않는다.

| 전체 행 수 N | 이동 시 검증 / 동기화 조회 | 다음 두 장의 검증 / 동기화 조회, 각 장 | 이동 → 정지 첫 장 → 유지의 쓰기 |
| ---: | ---: | ---: | --- |
| 100 | 200 / 200 | 200 / 0 | 192 → 192 → 0바이트 |
| 10,000 | 20,000 / 20,000 | 20,000 / 0 | 192 → 192 → 0바이트 |

두 입력 모두 이동과 정지 첫 장에 `scene.instances`의 오프셋 13,440에 한 행씩만 썼다. 정적 메시 쓰기는 0바이트였다. **전송 절감만으로 증분 처리를 판정하면 기존 경로도 통과한다.** 변경 집합이 제공될 때 원소 조회 수, 검사한 참조 수, 실제 패킹 행 수를 함께 확인해야 한다.

또한 [`FrameInputs.apply`](../../../../packages/rendering/src/integration/binding.ts#L219)는 `base.revision + stamp.revision`을 만든다. 같은 세대에서 게시 틱은 전진하고 원본 장면만 되돌린 `(2,1) → (1,2)`는 둘 다 3이다. 두 번째 장에서 기존 팩의 x는 1에 머물렀고 새 팩은 2였다. 이 반례는 하위 함수의 조합에서 재현했다. 원본과 게시 판이 모두 단조 증가하는 일반 실행에는 같은 충돌을 가정하지 않는다.

### 제안하는 입력과 처리

- [`ChangeSet`](../../../../packages/engine/src/composition/change-set.ts#L5)의 ID·이전 행·새 행·필드·순서와 [`ExtractedScene`](../../../../packages/rendering/src/integration/presentation.ts#L19)의 생산자·세대·판본을 연결한다. 메시 원본과 큰 배열은 불변 자산 참조로 유지한다. [`linkedTables`](../../../../packages/engine/src/operation/linked-tables.ts#L1)의 역참조는 실험용 선례다. 독립적인 변경 소스의 숫자 판이 같아도 한 커밋으로 간주할 수 없다.
- `승인된 장면 + 같은 계보의 변경 집합 → 참조 검증 → 영향받은 슬롯·경계·배치 → 변경된 표와 연속 전송 구간`으로 합성한다. 원본 판·게시 판·세대를 분리해 비교한다. ID 재사용 시 슬롯 세대를 올린다. 원본 되감기·기록 유실·기준 불일치에는 해당 시점의 신뢰할 수 있는 전체 입력으로 새 팩을 만들고 이전 이력을 폐기한다. 전체 입력조차 없으면 거절한다.
- 동일 커밋에서 삭제와 참조 교체를 함께 검증한다. 중간 순서로 잘못된 참조 오류를 내거나 오류 뒤 일부 슬롯을 공개하지 않는다. 예전 [그림자 변경 로그](../../../../packages/rendering/src/scene/pack.ts#L696)가 끊기면 전체 범위로 복귀하는 동작을 재사용한다. 정지 첫 장에도 이전 변환을 갱신하고, 한 뷰만 정지·복귀하면 그 뷰가 마지막으로 승인한 변환으로 검사한다.

<a id="shared"></a>
## 4. T1·T6와 T3의 접점 · 05의 공유와 실패 처리

[`sharedKeys`](../../../../packages/rendering/src/host/shared.ts#L45)는 뷰·월드·공통 범위를 구별한다. [그룹 서명](../../../../packages/rendering/src/host/view.ts#L733)은 프로그램·입력·레버·저장 크기와 필요할 때 카메라·크기를 포함한다. [`createDisplayGroup`](../../../../packages/rendering/src/integration/group.ts#L53)은 같은 그래프의 수요를 모으고, [공유 제출 뒤 뷰별 제출](../../../../packages/rendering/src/integration/group.ts#L108)을 진행한다. 서로 다른 공유 서명을 그대로 합치면 `groupConflict`다.

- 같은 셀·시각·표본 조건을 가진 월드 필드의 중복 수요만 합친다. 다른 셀은 별도 페이지로, 깊이·재투영·지터는 뷰별로 둔다. A의 컷으로 B가 읽는 월드 값을 폐기하지 않는다. 현재 셰이더의 `view.` 참조 검사만으로 각 중간식의 독립성을 확증할 수 없으므로 불명확한 경우 공유를 제한한다.
- [`pinShared`](../../../../packages/rendering/src/host/view.ts#L759)의 상태·세대 확인과 [제출 후 공개](../../../../packages/rendering/src/host/view.ts#L972)를 유지한다. 여러 장에 나뉜 결과는 마지막 완성본과 작업본을 분리하고 전체가 준비된 판만 독자에게 준다. 마지막 독자의 사용 종료까지 물리 저장소를 보호한다. 승인, GPU 완료, 시간 쿼리 회수는 각각 다른 사건이다.
- 두 번째 뷰가 제출 전에 명시적으로 거부되면 같은 요청에서 미제출 부분만 재시도한다. 결과 불명·세대 교체 시 자동 재제출을 막는다. 큐 완료를 증명하지 못하면 해당 저장소를 재사용하지 않는다. 원본 격자로 복구할 수 없으면 미지원으로 기록한다.

<a id="timing"></a>
## 5. T7 · 10의 원자료와 HUD를 같은 기록에서 파생하기

**현재 손실 지점** · 데모 `runtime.ts:50–52,349–365`는 `onTiming` 없이 장치를 만들고 CPU 구간과 가장 오래된 제출 묶음의 대기를 따로 기록한다. `profile.ts:34–104`는 다음 RAF에서 이전 간격을 닫고 최신 GPU 결과를 원래 뷰 프레임에 한 번 연결한다. [`host.collectTimings`](../../../../packages/rendering/src/host/renderer.ts#L111)는 최신 결과 하나와 최대 64개 대기 항목을 사용하며, 찾은 제출 이하의 항목을 제거한다. [공유 제출은 뷰 프레임이 없다](../../../../packages/rendering/src/host/view.ts#L848). 따라서 최신 A 관측만으로 그룹을 복원할 수 없다.

| 단계 | 재사용할 코드와 확장 방법 |
| --- | --- |
| 실행 식별 | [`SubmissionReceipt`](../../../../packages/rendering/src/host/view.ts#L987)와 [`frameEvidence`](../../../../packages/rendering/src/integration/evidence.ts#L35)로 원본 경로·선택 구현·계획·패스·소유자를 잇는다. 단일 뷰도 하나짜리 그룹으로 관측할 수 있다. `실행·장치 세션·장치 세대·제출 번호`로 응답을 찾고 `표시 세대·seq·공유 또는 뷰·뷰 프레임`으로 귀속한다. 승인된 제출 순서를 저장한다. |
| 장치 기록 | [`TimingObservation`](../../../../packages/rendering/src/device/types.ts#L134)에서 역순 응답·결측 사유를 받는다. [WebGPU](../../../../packages/rendering/src/device/webgpu/timer.ts#L100)는 같은 큐·세대의 `originNs`를 정수로 뺀 뒤 각 패스의 상대 구간을 정렬해 [합집합](../../../../packages/rendering/src/device/shared/timing.ts#L3)을 구한다. 4ms 두 구간이 2ms 겹치면 6ms다. 필수 구간이 누락되면 전체를 결측으로 둔다. |
| WebGL 2 | [관측 콜백 사용 시](../../../../packages/rendering/src/device/webgl2/timer.ts#L73) 제출 전체의 경과 시간을 기록한다. 공통 시작 시각이 없으면 여러 제출의 합집합을 계산할 수 없다. [기존 단일 쿼리](../../../../examples/rendering/graphics/meter.ts#L40)는 여러 제출을 거부한다. 그룹 전체를 감싸는 별도 쿼리 경계를 검토하되 내부 타이머와 중첩하지 않고, 범위·disjoint·만료를 검사한다. 총량만 있을 때 패스별 시간은 비워 둔다. |
| 원자료와 HUD | [예제 `timingBook`](../../../../examples/rendering/execution/measure/timing.ts#L56)의 중복·고아·늦은 응답 판정, [여러 제출 검산](../../../../examples/rendering/execution/measure/timing.ts#L16)을 공용 관측으로 옮길 후보로 둔다. [뷰 보고서](../../../../packages/rendering/src/host/report.ts#L37)의 현재 CPU 상태와 지연 GPU 결과를 제출별로 분리한다. 전체·유효·결측 표본 수, p95, 실제 크기, CPU 준비·검증·패킹·업로드·대기와 GPU 시간을 같은 기록에서 계산한다. |
| 실행 원인 | 캐시 적중·실패, 퇴거와 다시 만든 이유, 판본·영역·소비자, 생략 전후 작업량을 패스 결정에 연결한다. 선택한 픽셀에 한해 소유자·재질층·광원과 기여한 선언을 별도 재생에서 추적한다. 한 픽셀의 비용을 패스 시간으로 추정하지 않는다. 상세 추적을 켠 실행과 비용 측정은 분리한다. |

## 6. 재현과 02에서 판단할 사항

Node.js 24.18.0에서 다음 다섯 파일의 기존 시험 **73건이 모두 통과**했다. 스케줄, 슬롯·이전 변환, 그룹 재시도, 모의 타이머와 겹친 구간 검산을 확인했다. 아래 재현도 CPU에서만 수행했다. FHD·4K의 실기 비용이나 화질 검증은 포함하지 않는다.

```sh
node --import tsx --test --test-reporter=tap \
  packages/rendering/tests/{schedule,scene-pack,group,submission-timing}.test.ts \
  examples/rendering/execution/measure/timing.test.ts
```

<details>
<summary>한 행 이동과 판본 충돌을 저장소 루트에서 다시 확인하기</summary>

```sh
node --import tsx --input-type=module <<'JS'
import { boxMesh } from './packages/rendering/src/scene/meshes.ts'
import { createScenePack } from './packages/rendering/src/scene/pack.ts'
import { validateWorld } from './packages/rendering/src/scene/validate.ts'
import { createWorldBinding } from './packages/rendering/src/integration/binding.ts'
const base = {id:'w', meshes:[boxMesh('box',2)], textures:[], lights:[],
  surfaces:[{id:'s',program:'standard'}], environment:{}}
const row = (id,x) => ({id:String(id),mesh:'box',surface:'s',position:[x,0,0]})
for (const n of [100,10000]) {
  let reads = 0
  const observe = a => new Proxy(a, {get(a,k) {
    if (/^[0-9]+$/.test(String(k))) reads++
    return Reflect.get(a,k)
  }})
  const rows = Array.from({length:n},(_,i)=>row(i,i))
  const w = {...base,revision:1,instances:observe(rows)}
  const moved = {...base,revision:2,instances:observe(rows.with(70,row(70,300)))}
  const pack = createScenePack(), view = {}, writes = []
  const sink = {generation:()=>1,writeBuffer:(id,at,d)=>writes.push([id,at,d.byteLength])}
  validateWorld(w)
  pack.sync(w,view,0)
  pack.flush(sink)
  for (const f of [1,2,3]) {
    reads=0
    validateWorld(moved)
    const validation=reads
    reads=writes.length=0
    pack.sync(moved,view,f)
    pack.flush(sink)
    console.log(n,f,validation,reads,writes)
  }
}
const scope={id:'sim',generation:1}, view={}, pack=createScenePack()
const binding=createWorldBinding({scope,clock:'simulation',bindings:[],ports:{inputs:{},outputs:{}},
  provider:{read:()=>({ok:true,value:{}}),dispose(){}}}).value
for (const tick of [1,2]) {
  binding.publish({scope,tick,at:tick,outputs:[],state:{},stopped:false})
  const frame=binding.pin().value, direct=createScenePack()
  const world=frame.apply({...base,revision:3-tick,instances:[row(0,tick)]})
  pack.sync(world,view,tick)
  direct.sync(world,view,tick)
  const x = p => p.table('instances').read(0,'position')[0]
  console.log([3-tick,frame.stamp.revision],world.revision,x(pack),x(direct))
}
binding.dispose()
JS
```

</details>

02에서는 변경 신호를 제공하지 않는 스냅숏의 전체 검사 경로와 신뢰할 수 있는 변경 집합의 경계, 되감기의 계보 식별 방식, 부분 재검사와 전체 재구축을 선택할 조건, 뷰마다 다른 이력의 유지 비용을 비교한다. 계측은 WebGL 2의 그룹 쿼리 범위, 측정할 필수 패스와 실제로 비어 있던 패스의 판별법, 지연 응답 보관 한도를 고정해야 한다.
