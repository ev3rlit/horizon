# Procedural World · 통합 아키텍처와 개발 순서

2026-12-28 · **02 Max 설계 확정** · 설계 기준 `main@5123b631` · [제안서](proposal.ko.md) · [파일·타입](contract.ko.md) · [생성](generation.ko.md) · [실행](runtime.ko.md) · [인수 시험](acceptance.ko.md)

**같은 도로 단면에서 사람이 보는 포장, 바퀴가 딛는 면, 편집기로 선택하는 원본을 얻는다.** 산맥과 배수는 분지에서, 거리는 노선에서, 건물은 필지에서 결정한다. 타일은 이 결과를 필요한 곳에 가져오는 단위다.

## 다음 요청 · 03 Ultra

> 03 Ultra로 이 아키텍처와 연결된 공통 계약·생성·실행·인수 시험에 따라 Procedural World P0부터 P4까지 한 번에 구현하고 통합해주세요. [고정 선언](verification/red-mesa.world.json), [12초 입력](verification/drive-input.json), [독립 기대값](verification/contract-expected.json)과 기존 TALUS를 보존해주세요. 먼저 실제로 고개를 넘고 한쪽 바퀴를 갓길에 내렸다 돌아오는 12초를 만드세요. 이어서 분지와 본선, 옆길과 건축·식생, 굽이 한 값의 부분 재생성과 원복, 양방향 주행과 장치 검증까지 진행해주세요.
>
> 기존 공개 Operation·Collection·Execution, 모델링 v5, 지형·표시 기능을 우선 합성하고 아래에서 확인한 공백만 확장해주세요. 페이즈마다 시험하고 다음 구현으로 이어 가세요. 결정적 반례가 있으면 해당 계약과 영향받은 시험을 함께 수정해주세요. 에디터 예제 목록과 독립 앱에서 같은 선언을 열고 두 호스트의 WebGPU와 WebGL 2를 [실기 지침](acceptance.ko.md)에 따라 하나씩 확인해주세요. 실제 렌더링 원본을 진행 중에 채팅에 보여주시고, 작업 단위마다 커밋해주세요. 막힌 검사는 마지막 정상 판과 재개 조건을 남기고 독립 작업은 계속하세요. 전체 통합 결과와 미실행 항목을 구분하고 04가 비교할 기준판을 남겨주세요.

## 1. 이번에 선택한 구조

첫 제품은 **TALUS · 붉은 고원**이다. 8,192m 폭의 분지에 약 2.06km 왕복 2차로 본선, 옆길과 정비소·창고를 둔다. 사용자는 [세 장면](references.ko.md)을 한 지형에서 직접 오간다. 제작자는 도로 외측선을 선택해 굽이를 옮기고, 바뀐 토공·접속부·식생과 그대로 남은 원경을 확인한다. 이 편집을 다른 시드와 노선에서도 재현하는 것이 첫 버전의 절차적 제작 목표다.

```text
*.world.json 또는 *.world.yaml + talus.model.json   ↔   단일 전달본
                      ↓ 원본 위치·잠금·허용 연산·비용 검사
              읽기 범위가 명시된 불변 생성 계획
                      ↓
relief → erode → align → parcel → grade → build ──────┐
                                   └───→ distribute ─┴→ tiles ─┐
기존 TALUS 조립 → rig ──────────────────────────────────────────┼→ drive
공통 야외 환경 → daylight ─────────────────────────────────────┘
                      ↓ 상세 판과 준비된 영역을 승인
입력 기록 → Execution 120Hz → 네 접점·자세 → 확정 상태 → 표시 요청
                      ↑                                  ↓
편집 원본 ← 생성 규칙·키 ← 승인된 화면의 선택 표 ← 실제 표시 확인
```

그림은 주된 흐름을 보여 준다. 노드별로 읽는 모든 입력은 [공통 계약의 등록표](contract.ko.md)와 [11개 노드의 실제 선언](verification/red-mesa.world.json)에 고정한다. 생성 그래프는 비순환이다. 선택이 원본으로 돌아가는 화살표는 사용자가 새 편집을 요청하는 경계다.

| 검토한 대안 | 선택과 근거 |
| --- | --- |
| 모델 파일에 지형과 실행까지 추가하거나 월드에 별도 수식 언어 도입 | 월드 파일은 공간 관계를, v5 모델은 부품 조립을 소유한다. 기존 모델의 허용 어휘·예산·출처를 유지하고 수식은 기존 Operation으로 컴파일한다. |
| 타일이 침식·스윕·간격 경쟁을 각각 시작 | [01의 절단 실험](verification/reproduction.ko.md)에서 수심이 10→0m, 도로 끝 오차가 약 160mm였다. 분지 배수·전역 단면·고정 후보 목록을 먼저 결정한다. |
| 분지 전체를 12.5cm 격자로 생성 | 단일 높이 채널만 약 16GiB다. 침식 1,025², 표시 2,049², 차량 주변 241²로 분리한다. [02의 평면 실험](verification/design.ko.md)에서 작은 바탕 창으로 잔차를 복원했다. |
| 지형이 바뀔 때마다 본선까지 자동 탐색 | 고정 경유점이 편집 의도다. 본선은 경유점을 지나며, 옆길만 9개 후보에서 선택한다. 배수와 도로가 서로 재생성되는 순환을 차단한다. |
| 중앙선을 저절로 따라가는 차량 또는 고속 타이어 모델 | 입력·마찰 한계·조향 기하와 네 접점의 수직 응답을 적분한다. 원운동과 노면 이탈을 독립 검산할 수 있다. 고속 슬립·전복·실차 성능은 검증 범위 밖이다. |
| 셀마다 차량과 시계를 복제하거나 GPU가 만든 면을 역으로 읽기 | 상위 Execution 세션이 차량을 소유한다. CPU가 지지면을 확정하고 장치는 같은 판의 표현을 받는다. 카메라·표시 주기·장치 교체가 주행을 바꿀 수 없다. |

## 2. 코드의 소유자와 기존 엔진을 쓰는 경계

**03에서 추가할 패키지**는 `packages/procedural-world/`, 이름은 `@everlight/procedural-world`다. 루트의 [내보내기 규약](../../../package.json), [타입 경로](../../../tsconfig.json)와 [렌더링 패키지](../../../packages/rendering/package.json)에 맞춰 자체 exports, 타입 검사와 양쪽 호스트의 빌드 경로를 등록한다. 엔진 핵심은 월드 패키지·렌더러·예제를 참조하지 않는다.

| 새 진입점 또는 작업 위치 | 소유할 책임 | 사용하는 공개 경로 |
| --- | --- | --- |
| `@everlight/procedural-world` | 자료 스키마, 버전별 합성, 생성 계획·영향 계산, 지면·차량 계약. 파일·장치 접근 없음 | `everlight-engine/composition`의 [executionOrder와 checkConnection](../../../packages/engine/src/composition/index.ts), [operation](../../../packages/engine/src/operation/index.ts), [geometry](../../../packages/engine/src/geometry/index.ts), [result](../../../packages/engine/src/result.ts) |
| `/authoring` | 입력 위치·파일 잠금, 편집·원복·예외와 단일 파일 저장. 파일 I/O는 주입 | `everlight-engine/authoring`의 [readModelProjectSync와 projectDigest](../../../packages/engine/src/authoring.ts), `/modeling`의 [compileModelProject와 openModelProject](../../../packages/engine/src/modeling/index.ts) |
| `/terrain` | 순수 CPU 지형 및 배치 연산을 묶어 생성 계획에 공급. 장치 없이도 실행 | `@everlight/rendering/features`의 [terrain·field·ground masks·scatter](../../../packages/rendering/src/features/index.ts), `everlight-engine/field`와 `/modeling` |
| `/runtime` | 주행·입력·지역 상태와 준비된 타일의 소유권, 저장 경계 | `everlight-engine/execution`의 [compileExecution](../../../packages/engine/src/execution/plan.ts), `/worlds`의 [openExecutionWorld](../../../packages/engine/src/worlds/index.ts), [streaming](../../../packages/engine/src/streaming/index.ts)과 [camera](../../../packages/engine/src/camera/index.ts) |
| `/host` | 표시·선택·장치 생명주기, 앱과 에디터의 공용 연결 | `@everlight/rendering/integration`의 [linkRendering·openPresentation·createDisplayGroup](../../../packages/rendering/src/integration/index.ts), `/features`의 [fieldHost](../../../packages/rendering/src/features/field/index.ts), `/host`의 [instancePublisher](../../../packages/rendering/src/host/index.ts) |
| `examples/procedural-world/red-mesa/` | 시드·경유점·필지·룩·입력·카메라, TALUS 운동 연결표, 사용자 조작과 독립 앱 | [픽업 원본](../../../examples/procedural-modeling/pickup/talus.model.json)을 가상 파일로 제공한다. [에디터 진입부](../../../packages/editor/src/main.tsx#L72-L107)에 같은 프로젝트를 등록한다. 기존 pickup 경로를 보존한다. |

첫 열의 `/`로 시작하는 네 경로는 새 패키지의 하위 내보내기다. 마지막 열에서 축약한 하위 경로는 각 행의 기존 패키지에 속한다. **예제와 에디터는 같은 문서와 화면 연결을 사용한다.** 한쪽에서 계산한 가짜 주행 결과나 저장된 메시만 다른 쪽에 전달할 수 없다. `verification/`과 엔진 내부 상대 경로는 제품에서 import하지 않는다. 샘플에 포함하는 선언과 입력은 기준 파일과의 일치 시험을 둔다.

건물·바위·식생의 형태는 노출된 조합과 모델 자산으로 작성한다. 표본에 없는 별도 파일을 묵시적으로 읽지 않는다. 첫 `build@1`의 반복 모듈은 버전 잠금에 든 공개 조합으로 공급한다. 외부 모델을 선택하는 변형은 파일 목록과 참조 요약에 그 자산을 추가해야 한다. 첫 전달본은 [계약](contract.ko.md)의 경로·크기·도달 조건을 그대로 지킨다.

## 3. 공통 경계가 만나는 지점

아래는 **03에서 구현할** 공개 진입점의 최소 서명이다. 문서의 `Cut`은 월드 산출물 판을 뜻하므로 내보낼 때 `WorldCut`으로 명명한다. `Result`·`Scope`·`Ticket`·`ExecutionRequest`는 기존 타입을 사용한다. 파일 형식과 실시간 상태를 하나의 직렬화 대상으로 묶지 않는다.

```ts
declare function readWorldRecipe(input: WorldInput, registry: Registry): Result<WorldSource>
declare function compileProceduralWorld(source: WorldSource, limits: Limits): Result<ProceduralPlan>
declare function openWorldDocument(plan: ProceduralPlan, ports: AuthorPorts): Result<WorldDocument>
declare function openDrive(active: Active<Drive>, ports: DrivePorts): Result<DriveSession>

interface ProceduralPlan {
  readonly source: WorldSource
  readonly order: readonly Id[]
  evaluate(request: BuildRequest, ports: BuildPorts): Promise<Result<Candidate<Drive>>>
}
interface WorldDocument {
  active(): Result<Active<Drive>>
  edit(change: Edit): Promise<Result<Candidate<Drive>>>
  publish(candidate: Candidate<Drive>, boundary: Boundary): Result<Active<Drive>>
  locate(frame: FrameKey, hit: Hit): Result<Provenance>
  pack(expectedPublication: number): Result<Delivery>
  dispose(): void
}
interface DriveSession {
  submit(input: DriveInput): Result<void>
  advance(request: ExecutionRequest): Result<DriveReport>
  ground(query: GroundRequest): Result<GroundResult>
  snapshot(): Result<DriveSave>
  dispose(): void
}
```

| 경계 자료 | 책임과 불변식 |
| --- | --- |
| `Registry, WorldSource, Limits` | 신뢰된 버전별 스키마·합성·검사 함수와 잠금을 조회한다. 검증한 Recipe, 위치 지도, 참조 원문과 잠금을 보존한다. [비용 상한](contract.ko.md)을 적용한다. |
| `BuildRequest, BuildPorts` | scope·기대 게시 번호·요청·정밀도·필요 영역·이전 승인 자료를 입력한다. 이전 자료가 없으면 전체 평가다. 고정된 입력, 읽기 전용 캐시 조회·계산 제공자·취소 신호만 받는다. 계획은 실행별 가변 데이터를 보관하지 않는다. |
| `Candidate<T>, Active<T>` | 후보는 결과 T와 입력 판·계산 범위·예약·반납 의무를 소유한다. 승인 전에는 게시 번호가 없다. 채택되면 상세 결과·WorldCut과 대여 소유권이 활성 집합에 넘어간다. 그 밖에는 폐기한다. 이중 승인과 반환 뒤 접근을 거절한다. |
| `AuthorPorts, Boundary` | Execution의 저작 세션, 문서 이력과 저장 포트를 연결한다. 경계는 기대 판·요청·ticket·마지막 확정 틱과 정차 조건을 대조한다. 상세 승인과 화면 확인 사이에는 후속 주행과 저장 완료 알림을 보류한다. |
| `DrivePorts, DriveReport, DriveSave` | 확정 지면·영역 준비 상태·틱별 입력·주행 시계를 연결한다. 보고에는 처리한 step, 확정 tick, 남은 요청과 지연 사유가 있다. 저장은 [R5](runtime.ko.md)의 닫힌 경계에서만 가능하다. |

최초 `evaluate`도 빈 활성 집합에 대한 후보다. 문서가 이 후보를 승인한 다음 `openDrive`를 호출한다. 이후 편집은 능동 세션의 제어 틱을 사용한다. `publish`는 준비가 끝난 상세 후보만 소비한다. 미리보기는 별도 표시로 보낸다. `pack`은 파일을 만들고, 실제 저장 포트가 파일 판을 대조해 기록한다. 실행 저장본은 `snapshot`으로 별도 취득한다.

### 기존 합성기로 내리는 방법

1. `read`의 슬롯을 생산자 목록으로 바꿔 `executionOrder`로 정렬한다. 타입이 같은 두 입력도 슬롯 이름은 보존한다. 수치 포트에는 기존 `checkConnection`을 적용한다. 영역과 표본 규칙은 [속성 계약](contract.ko.md)에서 더 검사한다.
2. 각 노드의 수식·반복 조합에는 [Operation](../../../packages/engine/src/operation/index.ts)의 `compile`과 실행별 `open` 또는 일회성 `execute`를 쓴다. 예를 들어 격자 후보 → `collection.map`으로 지면 속성 읽기 → `filter`로 적격 판정 → 간격 경쟁 → `groupBy`로 필지별 수량 집계 순이다. [기존 배치 시험](../../../tests/operation-domains.test.ts#L179-L245)처럼 후보별 난수는 좌표와 채널에 묶는다. 래스터·메시는 전용 연산이 소유하고 대형 버퍼를 레코드 배열로 해체하지 않는다.
3. 실행 의존성은 [Execution의 Group·Unit·Work](../../../packages/engine/src/execution/types.ts#L10-L46)로 내린다. 입력 판이 바뀐 작업만 요청한다. `Work`에 읽기·쓰기·효과를 선언하고 큰 결과는 세션 저장소에서 stamp로 찾는다. 타일을 생성하는 워커가 파일·화면·주행 판을 직접 바꿀 수 없다. 지연 응답의 ticket과 원 판을 모두 확인한다.
4. 표시에는 `linkRendering`의 수치 바인딩과 `fieldHost`의 래스터를 연결한다. 데이터가 같은 월드 객체에 귀속되는지 [R5](runtime.ko.md)대로 검사한다. `DisplayGroupReport`를 받았을 때는 아직 제출 단계다. 장치 완료 후 그 프레임의 선택 표를 공개한다.

### 공용 기능으로 확장하는 최소 단위

기존 [scatter](../../../packages/rendering/src/features/scatter.ts#L115-L200)는 높이·경사·수분과 밀도를 읽은 뒤 이웃 우선순위를 계산한다. 포장 안 후보가 포장 밖 이웃을 탈락시킨 후 자신도 지워지는 사례를 막기 위해 **후보의 적격 여부**만 확장한다. 나머지 공간 합성은 월드 패키지에서 시작한다.

| [새 연산 검토 기준](../../../rules/constitution/README.md#L309-L319) | 적격 마스크의 결정 |
| --- | --- |
| 원자성·독립성 | `ScatterRule.eligibility?: Id` 한 개로 위치의 허용 여부를 읽는다. 도로·차량에 대한 지식이 없다. |
| 합성 가능성·직교성 | `ScatterSources.eligible?(id,x,z): boolean`을 같은 판의 지면과 함께 공급한다. 기존 필터와 논리곱으로 적용한 후 경쟁한다. 간격·순위·밀도는 그대로다. |
| 비중복성 | 높이·경사·수분이 동일한 두 위치 중 한 곳만 금지하는 마스크를 기존 세 범위로 표현할 수 없다. 고정 후보에서 쓰는 `resolveModelSites`는 전체 후보 명단이 필요하다. |
| 예측 가능성·분석 가능성 | 선언에 없는 입력은 무시한다. 선언 후 공급자 누락·범위 밖·잘못된 반환은 실패다. 여백까지 읽는 범위와 마스크 판을 캐시 의존성에 포함한다. 기존 결과와 신규 분할·정순·역순 검사를 함께 고정한다. |

## 4. 굽이 하나를 바꾸는 전체 흐름

1. 실제 표시된 외측선의 `FrameKey`와 면 키로 `main → anchors → bend-01 → offsetM`을 찾는다. 드래그 중에는 별도 미리보기만 표시한다. 정차한 상태에서 0→12m를 한 번 확정한다.
2. [계산 결과](verification/contract-expected.json)에서 본선은 2,058.507988m에서 2,065.802498m로 길어진다. 원곡선 네 구간, 양쪽 12m 편경사 필터, 이전·새 토공과 배수 영역, 옆길 접속과 배치 경쟁을 검사한다. 이후 구간의 점선 위상은 끝까지 7.294510m 이동한다. 지형의 원래 침식, 먼 능선, 문 마감은 재사용한다.
3. 출처를 포함한 표시·접촉·선택과 현재 네 바퀴의 새 지지를 한 후보에서 확인한다. 지지가 사라지면 이전 판을 보존한다. 유효하면 제어 틱에서 승인하고 확인된 새 화면에서만 편집을 계속한다.
4. 편집 전 주행 입력을 같은 위치에서 재생한다. 예전 길을 따라가던 차와 달라진 노면의 관계를 본다. 원복은 게시 번호를 늘리고 이전 내용과 접촉 이력을 복구한다. **02에서 수치로 확인한 부분은 곡선·길이·평면 배치와 평지 기댓값이다.** 토량의 증감, 실제 관목 제거와 주행 결과는 03에서 [P3 시험](acceptance.ko.md)으로 확인한다.

## 5. 한 번의 구현 안에서 이어지는 순서

| 페이즈와 선행 결과 | 구현 단위 | 다음 단계에 넘기는 근거 |
| --- | --- | --- |
| P0 · 현행 엔진과 TALUS | 계약 로더와 부분 계획, 고개·갓길, 네 바퀴, 직접 조작·카메라·기록 | [입력 T](verification/drive-input.json)의 실제 12초와 평지 F의 독립 비교, 두 축거 |
| P1 · P0의 지면 포트 | 분지·암층·침식, 본선 전체, 단면·토공·배수와 경계 | 노선 세 경우의 길이와 이음, 수계 반례, 양방향 주행 |
| P2 · P1의 확정 지면 | 옆길·필지와 마당, 건물·식생·암석, 적격 마스크 | 실제 회차와 재진입, 다른 필지와 순서 독립성 |
| P3 · P1과 P2의 원본 대응 | 두 호스트의 선택·부분 재생성·원복·저장·전달과 실패 복구 | 네 가지 단일 편집, 전체 계산과의 일치, 실패 주입 |
| P4 · P0~P3 통합본 | 타일 적재·퇴거·표시, 낮과 석양, 입력 재생과 장치 계측 | A~D, 두 호스트 × 두 API 원본과 회귀, 관찰자 원문, 측정 기준판 |

**[03 구현과 실행 방법](execution.ko.md)** · 설계 당시의 [01 사례](verification/reproduction.ko.md)와 [02 실험 및 기존 시험 227건](verification/design.ko.md)은 기준선이다. 이후의 주행·장치·관찰 결과는 구현 기록에서 구분한다. 이후 [인수 문서](acceptance.ko.md)의 04는 네 조합에서 미달한 항목만 최대 세 변경안까지 개선하고, 05는 빈 캐시와 새 프로세스에서 교차 검증한다. 무한 지형, 범용 교량·터널, 교통·대도시, 분산 생성과 GPU 생성은 첫 코스의 선행 의존성에 포함하지 않는다.
