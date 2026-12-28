# Graphics v2 · 02 선언, 공개 인터페이스와 실행 자료

[통합 설계](execution-contract.ko.md) · [월드·범위·캐시](execution-runtime.ko.md) · [가시성·실행](execution-visibility.ko.md) · [재질·빛·혼합 표면](execution-shading.ko.md) · [계측과 판정](execution-acceptance.ko.md)

**이 문서의 추가 타입과 멤버는 03에서 구현할 규격이다.** 아래 TypeScript 블록은 순서대로 연결해 [현행 타입과 함께 검사](execution-verification.ko.md#types)한다. `declare`는 서명만 뜻한다. 검사용 상대 경로를 썼으며 실제 공개 위치는 각 절에 명시했다. 실행 가능한 기존 호출과 제안하는 호출을 구별한다.

## 1. 제작자가 여전히 쓰는 것

아래는 현재 사용할 수 있는 선언이다. 같은 격자를 색과 거칠기에 쓰고 그 위에 동적인 수분을 얹는다. `surface.wet`의 결과를 다른 층에 다시 쓸 수 있다. 별도 블록으로 바꾼 것은 제작자가 수정할 때의 출처와 적용 위치를 유지하기 위해서다.

```ts
import { render, type Document as RenderDocument, type Pass, type Texture,
  type Material, type Read as ResourceRead, type Plan, type Id,
  type Capabilities, type FrameRequest, type ScheduledFrame } from '../../../../packages/rendering/src/index.ts'
import { color, field, point, surface, defineMaterial, type Surface as SurfaceNode }
  from '../../../../packages/rendering/src/features/material/index.ts'
import type { RenderWorld, RenderView, ViewOptions, ViewReport, RendererOptions }
  from '../../../../packages/rendering/src/host/index.ts'
import type { DisplayGroupReport, SubmissionReceipt, Evidence }
  from '../../../../packages/rendering/src/integration/index.ts'
import type { TimingObservation } from '../../../../packages/rendering/src/backend.ts'
import type { Result, Stamp } from '../../../../packages/rendering/src/engine.ts'

const grain = field.fbm({ at: point.world(), seed: 371, size: 0.42, octaves: 4 })
const stone = surface.of({
  color: color.ramp(grain, [[-0.55, color.hex('#201e20')], [0.55, color.hex('#63584a')]]),
  roughness: field.smooth(grain, -0.7, 0.8),
})
const finish = (base: SurfaceNode) => surface.wet(base, field.input('weather.rain'))
const baseDoc = render.define('shore.base', defineMaterial('shore', stone))
const edited = render.define('shore.wet', baseDoc,
  render.override(defineMaterial('shore', finish(stone))))
const withShore = (scene: RenderDocument) => render.define('shore.scene', scene, edited)
```

`baseDoc`와 `edited`는 조립 중인 문서다. 바닥을 그리려면 최종 장면에서 `Surface.program='shore'`와 입력 제공자, 형상·조명·출력을 연결한다. [재질 생성](../../../../packages/rendering/src/features/material/define.ts#L17)은 지금도 셰이더 모듈을 돌려준다. 03에서는 같은 호출이 모듈을 생성하기 전의 자료도 보존한다. 이름과 코드가 비슷하다는 이유로 식의 동일성을 추정하지 않는다.

<a id="author"></a>
## 2. 기존 문서를 확장하는 세 지점

공개 선언에는 **무엇을 읽는지와 그 의미**만 보탠다. 스레드 수, 물리 슬롯, 타일 크기, 장치 주소, 캐시 적중 여부는 선언에 넣지 않는다. 아래 `...02` 별칭은 검산할 때 기존 타입과 합친 모양이다. 구현에서는 원래 타입을 확장하고 이 별칭은 내보내지 않는다.

```ts
type Pair = readonly [number, number]
type Domain = 'world-xz' | 'world-xyz' | 'light' | 'probe' | 'view' | 'screen' | 'object'
type Footprint =
  | Readonly<{ kind: 'all' }>
  | Readonly<{ kind: 'grid', step: Pair, shift: Pair, halo: Pair,
               edge: 'clamp' | 'repeat' | 'border' }>
  | Readonly<{ kind: 'projection', transform: Id, bounds: Id, halo: Pair }>
type Evaluation = Readonly<{
  version: 1
  domain: Domain
  output: Id
  samples: readonly Readonly<{ read: ResourceRead['as'], footprint: Footprint }>[]
  consumer: 'camera' | 'shadow' | 'probe' | 'reflection' | 'medium' | 'shared'
  depends: readonly ('time' | 'view' | 'jitter' | 'derivatives' | 'history' | 'order')[]
}>
type DepthChain = Readonly<{ stages: readonly [Id, ...Id[]], initial: number }>
type ValueStep = Readonly<{
  op: string
  args: readonly number[]
  gives: SurfaceNode['args'][number]['gives']
  params: Readonly<Record<string, number | string | boolean | readonly number[]>>
}>
type SurfaceGraph = Readonly<{ version: 1, steps: readonly ValueStep[], result: number }>
type Pass02 = Pass & Readonly<{ evaluation?: Evaluation }>
type Texture02 = Texture & Readonly<{ depthChain?: DepthChain }>
type Material02 = Material & Readonly<{ graph?: SurfaceGraph }>
const wetness = {
  version: 1, domain: 'world-xz', consumer: 'shared', output: 'wetness', depends: [],
  samples: [{ read: 'rain', footprint: {
    kind: 'grid', step: [1,1], shift: [0,0], halo: [1,1], edge: 'clamp'
  }}]
} as const satisfies Evaluation
const depth = { stages: ['occluder','opaque'], initial: 0 } as const satisfies DepthChain
```

예시의 `wetness`는 읽기 별칭 `rain`과 쓰기 별칭 `wetness`가 있는 한 칸 반경 필터의 `evaluation`이다. `depends:[]`여도 강수 입력의 판을 추적한다. `depth`는 공용 역깊이 텍스처의 `depthChain`이다. 각 조각은 원래 패스와 자원 생성자에 전달한다.

| 위치 | 03에서 공개할 계약과 검사 |
| --- | --- |
| `@everlight/rendering`의 `PassBase.evaluation?` | 기존 `pass.image/raster/compute` 생성자에서 받는다. `output`은 `writes[].as`의 기준 출력, `read`는 같은 패스의 `reads[].as`다. 누락된 읽기와 암묵적 입력은 영향 범위 전체로 잡는다. 여러 출력의 표본 격자가 다르면 분리하거나 전부 실행한다. `depends`로 의존성을 추가할 수 있다. |
| `Texture.depthChain?` | [단계 간 깊이](execution-visibility.ko.md#chain)의 초기값과 보존할 순서다. `stages`의 연속 부분열이며 한 깊이 자원에만 적용한다. 색상·서로 다른 그림자 레이어·별개 텍스처를 연결할 수 없다. |
| `Material.graph?` | `@everlight/rendering/material`의 `defineMaterial`이 모듈을 만들면서 내보낼 타입 있는 식 그래프다. `op`는 버전이 있는 등록 연산, `params`는 값, 인수는 앞선 노드의 인덱스다. 사용자 코드만 있으면 원래 모듈을 쓴다. [T4](execution-shading.ko.md#material)에서 다룬다. |

**범위를 좁힐 수 있는 근거.** `evaluation`을 임의로 적어도 셰이더 코드의 순수성이나 경계가 증명되지 않는다. 등록 연산의 검증된 전개 또는 컴파일러가 확인할 수 있는 식에서 최소 필요 범위를 유도하고, 선언이 더 넓으면 합집합을 쓴다. 명백히 더 좁은 선언은 `render.footprint`로 거부한다. 불투명한 모듈은 전체를 평가하고 이유를 남긴다. 확장자가 제공한 코드에도 같은 규칙을 적용한다. `effect`, `when`, `cycle`, `previous`, `blend`, 읽기와 쓰기 순서가 우선한다.

**직렬화 규칙.** [rendering.source v1](../../../../packages/rendering/src/ir/source.ts#L16)의 `program.compose[].use/options`와 `bindings`를 유지한다. 호출의 인수와 의미가 그대로인 경우 내부 메타데이터만 생성한다. 호출 의미가 달라질 때만 새 `@번호`를 쓴다. [문서 스키마](../../../../packages/rendering/src/ir/schema.ts)와 JSON Schema, 파서, 해시, 출처를 함께 갱신한다. 기존 확장 문서 v1도 읽고, 새 선택 필드가 없는 문서는 보수적으로 실행한다. 새 필드가 든 확장본은 옛 엄격한 파서에서 거부될 수 있다. 구버전 교환에는 이전 호출 원본과 그 라이브러리 판을 사용한다. 실행 의미가 빠진 선언을 조용히 저장하지 않는다.

- `render.define / compose / extend / within / override / remove`의 반환·충돌 규칙을 유지한다. 읽기 모양을 수정해도 `Feature → Document → Document`로 다시 합성된다. `evaluation`을 기존 패스와 따로 덮어쓰는 이름 공간을 만들지 않는다.
- 공개 편집 원본에는 함수·장치·Map·페이지 핸들을 허용하지 않는다. `version`, `kind`, ID, 중복 읽기 별칭, 참조, 필터 가장자리, 단위·좌표계, 유한수, 음수 크기, 오프셋과 인덱스의 정수 범위를 엄격하게 검증한다. 코드 생성물과 선언된 그래프가 맞지 않으면 `render.materialGraph`다. 같은 정규 의미와 역량으로 같은 계획이 나와야 한다.
- [compileSource](../../../../packages/rendering/src/ir/source.ts#L188)와 직접 합성한 [checkFrame](../../../../packages/rendering/src/features/frame/check.ts#L145) 양쪽에서 의미 검사를 거친다. 일반 `compilePlanResult`에도 공통 검사를 연결한다. 완전한 지연 프레임 전용 검사는 `contract:'frame'` 또는 명시적 `checkFrame`에 한정한다.

<a id="host"></a>
## 3. 호스트와 월드 변경

`@everlight/rendering/host`가 실행 정책과 장면 변경을 받는다. `world`는 현재 [RenderWorld](../../../../packages/rendering/src/scene/types.ts#L130)다. 숫자 판본은 호환을 위해 유지한다. `Stamp`는 [실행의 기존 판](../../../../packages/engine/src/execution/types.ts#L49)을 가리킨다. 새 전역 시계를 만들지 않는다.

```ts
type Version = Readonly<{
  world: Id, lineage: Id, base: number, publication: Stamp | null, snapshot: Id
}>
type TableName = 'meshes' | 'textures' | 'surfaces' | 'instances' | 'lights' | 'probes'
type Row<K extends TableName> = NonNullable<RenderWorld[K]>[number]
type EditRow = { [K in TableName]:
  | Readonly<{ table: K, op: 'put', row: Row<K>, beforeId?: Id | null }>
  | Readonly<{ table: K, op: 'remove', id: Id }>
}[TableName]
type Rect = readonly [number, number, number, number]
type Patch = Readonly<{
  port: Id, oldRevision: number, revision: number, rects: readonly Rect[]
}>
type SceneUpdate =
  | Readonly<{ kind: 'snapshot', version: Version, world: RenderWorld }>
  | Readonly<{ kind: 'delta', parent: Version, version: Version,
      rows: readonly EditRow[], environment?: RenderWorld['environment'],
      eraseInputs?: readonly Id[], patches?: readonly Patch[],
      deformations?: RenderWorld['deformations'] | null,
      fallback?: Readonly<{ version: Version, world: RenderWorld }> }>
type Update02 = Omit<Partial<ViewOptions>, 'id' | 'world'> & (
    | Readonly<{ world?: RenderWorld, sceneUpdate?: never }>
    | Readonly<{ world?: never, sceneUpdate: SceneUpdate }>
)
type Policy = Readonly<{
  resolution: 'native'
  limits: Readonly<{ totalBytes: number, cacheBytes: number, workBytes: number }>
  trace: 'off' | 'counters' | 'detail'
}> & (
  | Readonly<{ mode: 'reference' | 'auto', force?: never }>
  | Readonly<{ mode: 'forced', force: Readonly<{ work: Id, route: Route }> }>
)
type Options02 = RendererOptions & Readonly<{ execution?: Policy }>
type View02 = Omit<RenderView, 'update' | 'inspect'> & {
  update(change: Update02): Promise<void>
  inspect(): ViewReport & Readonly<{ work?: FrameWork }>
}
```

1. `createRenderer({device, modules, execution})`로 생성한다. `renderer.view({id, world, document, camera, size, scale, place})`는 유지한다. `execution` 생략 시 기존 앱의 해상도 정책과 직접 실행을 유지한다. 이번 통합 장면은 정책을 명시한다. `native`에서 1:1 이외의 배율과 동적 전환은 `render.nativeSize`다. `force`는 검증용 `forced`에만 하나 필요하다. 불가능한 강제 경로는 거부한다.
2. 첫 `view`에 단순 월드를 주면 내부에서 고유한 초기 판을 발급한다. 변경을 공급할 제작 도구나 [바인딩](../../../../packages/rendering/src/integration/binding.ts#L219)은 첫 제출 전에 `view.update({sceneUpdate: {kind:'snapshot', …}})`로 계보를 연다. 동일한 월드와 게시 판을 보는 여러 뷰는 변경을 한 번만 준비하고 뷰별로 같은 판을 설치한다. `world` 교체는 이전 변경 연쇄를 끝낸다. `sceneUpdate`는 다음 요청에 저장되는 뷰 옵션이 아니다.
3. `put`에서 기존 ID는 같은 순서를 유지하고 새 ID는 끝에 넣는다. `beforeId`는 해당 행 앞, `null`은 맨 끝이다. `environment`는 키별 교체, `eraseInputs`는 삭제, `deformations:null`은 해제다. `patches`는 해당 판의 필드 데이터가 바인딩으로 도착했을 때만 유효하다. 삼각형·화소 배열은 불변 자산을 참조한다. 호스트용 형식이며 JSON 호출에 큰 배열을 삽입하지 않는다.
4. `update`의 성공은 준비와 입력 설치를 의미한다. 화면 표시·제출·GPU 완료를 뜻하지 않는다. [세대·거부·재시도 규칙](execution-runtime.ko.md#commit)을 적용한다. `ViewReport`의 기존 열과 `passes[].state`를 유지하고 추가 근거는 `work`에서 읽는다.

<a id="plans"></a>
## 4. 컴파일러와 런타임 사이의 값

아래 타입은 `packages/rendering/src/compile`과 `host` 사이의 계약이다. `readonly` 레코드는 외부 설명용이다. 실행 중에는 계획별 고정 인덱스, 열 단위 배열, 비트 집합과 범위 목록으로 내린다. `Id`는 이 절에서 해당 계획 또는 해당 프레임에 속한 표·버퍼의 참조다. 참조는 다른 세대의 표에서 해석할 수 없다.

```ts
type Ref = Readonly<{ id: Id, generation: number }>
type Actor = Readonly<{ consumer: Evaluation['consumer'], id: Id, view: Id | null }>
type Region = Readonly<{ space: Id, domain: Domain, mip: number, layer: number }> & (
  | Readonly<{ kind: 'all' | 'empty' }>
  | Readonly<{ kind: 'rects', rects: readonly Rect[] }>
  | Readonly<{ kind: 'ids', set: Ref }>
)
type WorkId = Readonly<{ feature: Id, implementation: Id, pass: Id, output: Id }>
type Operation = Readonly<{
  key: WorkId, sourcePaths: readonly (readonly (string | number)[])[],
  reads: readonly number[], writes: readonly number[],
  evaluation: Evaluation | null, choices: readonly Route[], hasEffect: boolean
}>
type WorkPlan = Readonly<{ hash: string, ops: readonly Operation[], layout: Id }>
type Delta = Readonly<{
  version: Version, dirty: readonly Region[], oldBounds: Ref, newBounds: Ref,
  changedSlots: Ref, retire: Ref, uploads: readonly Readonly<{
    buffer: Id, offsetBytes: number, lengthBytes: number }>[]
}>
type Demand = Readonly<{ op: number, actor: Actor, need: Region, invalid: Region }>
type Selection = Readonly<{
  actor: Actor, phase: 'early' | 'recheck' | 'visible',
  live: Ref, deferred: Ref, tiles: Ref, requests: Ref
}>
type Reuse = Readonly<{
  read: readonly Ref[], fresh: Region, missing: Region, reserve: readonly Ref[]
}>
type Route = 'direct' | 'reuse' | 'tiles' | 'hardware' | 'compute' | 'hybrid'
type Dispatch = Readonly<{
  op: number, actor: Actor, route: Route, region: Region, list?: Ref, reason: Reason
}>
type Reason = 'required' | 'changed' | 'unseen' | 'new' | 'hit' | 'empty' | 'unknown'
  | 'cut' | 'evicted' | 'missing' | 'dense' | 'overflow' | 'budget' | 'unsupported'
  | 'invalidHistory' | 'generation' | 'effect' | 'disjoint' | 'rejected'
type Decision = Readonly<{
  key: WorkId, actor: Actor, ordinal: number, demand: Demand,
  action: 'execute' | 'reuse' | 'skip' | 'fallback', reason: Reason,
  dispatches: readonly number[], proof?: Ref
}>
type FrameWork = Readonly<{
  seq: number, version: Version, planHash: string, workHash: string, deviceGeneration: number,
  dispatches: readonly Dispatch[], decisions: readonly Decision[],
  counters: Readonly<Record<string, number>>
}>
```

- `compilePlanResult` 성공 시 [Plan](../../../../packages/rendering/src/ir/types.ts#L545)에 `work?: WorkPlan`을 함께 준비한다. 원본 계획은 선언과 표준 역량의 동일성, `work.hash`는 적용하는 규칙 판·물리 배치·실행 후보의 동일성을 나타낸다. 실행 시각, 실제 적중과 측정치는 두 해시에서 제외한다. 실행 모드가 셰이더나 배치를 바꾸면 별도 실물 파이프라인 키에도 반영한다.
- `Region.rects`는 왼쪽 위 포함, 오른쪽 아래 제외인 `[x0,y0,x1,y1]`이다. 3차원은 슬라이스별 영역으로 내린다. `ids`는 객체·페이지·클러스터의 유한 집합이다. `space`는 축·원점·단위·표본 격자와 범위를 가진 등록 공간이다. 다른 공간을 합치기 전에 명시적으로 변환한다.
- `force.work`는 `WorkId`의 네 값을 순서대로 JSON 배열로 직렬화한 문자열이다. 공백 없이 직렬화하며 이 값은 경로를 가리키는 내부 식별자다. 점으로 이어 붙이지 않는다. 같은 원본이 여러 연산으로 분리되면 모든 출처 경로를 보존하고 컴파일러가 만든 하위 연산의 출력 이름을 구분한다.

## 5. T1–T7의 함수 경계

```ts
type Context = Readonly<{
  plan: Plan, work: WorkPlan, caps: Capabilities, request: FrameRequest,
  version: Version, seq: number, deviceGeneration: number, state: Ref
}>
type Candidate<T> = Readonly<{ value: T, next: Ref }>
type SurfacePlan = Readonly<{ graph: SurfaceGraph, perSample: readonly number[],
  perGrid: readonly number[], common: readonly number[], direct: readonly number[] }>
type RecordEntry = Readonly<{
  receipt: SubmissionReceipt, origins: readonly Evidence[], work: FrameWork,
  observation: TimingObservation | null
}>
type TraceScope = Readonly<{
  run: Id, session: Id, queue: Id, deviceGeneration: number, displayGeneration: number,
  attempts: readonly Readonly<{ owner: Id | null, attempt: number, work: FrameWork,
    outcome: 'empty' | 'rejected' | 'accepted' | 'unknown', submissions: readonly number[] }>[]
}>

declare function prepareDelta(previous: Ref, change: SceneUpdate): Result<Candidate<Delta>>
declare function propagate(ctx: Context, delta: Delta, roots: readonly Demand[]): Result<readonly Demand[]>
declare function selectVisible(ctx: Context, actor: Actor, phase: Selection['phase'],
  delta: Delta, depth: Ref | null): Result<Candidate<Selection>>
declare function planReuse(ctx: Context, demand: Demand, valid: Ref): Result<Candidate<Reuse>>
declare function partitionSurface(graph: SurfaceGraph, caps: Capabilities): Result<SurfacePlan>
declare function lowerWork(ctx: Context, scheduled: ScheduledFrame, selection: Selection,
  demand: Demand, reuse: Reuse): Result<readonly Dispatch[]>
type GroupTiming = Readonly<{
  seq: number, deviceGeneration: number, submissions: readonly number[],
  status: 'complete' | 'pending' | 'missing' | 'invalid',
  elapsedMs: number | null, reason?: string
}>
declare function attribute(scope: TraceScope, group: DisplayGroupReport, entries: readonly RecordEntry[],
  groupTiming?: GroupTiming): Result<FrameTrace>
type FrameTrace = Readonly<{ scope: TraceScope, seq: number, gpuMs: number | null,
  status: GroupTiming['status'], reason?: string, entries: readonly RecordEntry[],
  groupTiming?: GroupTiming }>
```

| 기술 | 함수가 끝날 때 지켜야 하는 조건 |
| --- | --- |
| T1 `propagate` | 변경과 수요를 같은 생산자 좌표로 보낸다. 외부 효과는 최종 색이 없어도 실행 루트에 남는다. |
| T2 `selectVisible` | `early`에서 알 수 없는 후보는 유지 또는 보류한다. `recheck`는 현재 깊이로 판정한다. 누락된 뷰의 목록을 복사하지 않는다. |
| T3 `planReuse` | `fresh`와 `missing`은 겹치지 않으며 합치면 `need`다. 예약은 공개 전의 후보 상태다. |
| T4 `partitionSurface` | 분류가 모든 도달 가능한 노드를 덮는다. 원본 식·평가 순서·미분을 복원할 수 있어야 한다. |
| T5 `lowerWork` | 각 대상 표본에 한 소유자와 필요한 모든 기여를 배정한다. 빈 전용 목록도 일반 그리기와 초기화 의무를 없애지 않는다. |
| T6 `prepareDelta` | 성공 전 기존 판은 불변이다. 실패 시 예약을 반납한다. 승인 뒤에도 이전 세대를 읽는 제출을 보호한다. |
| T7 `attribute` | 공유·A·B의 제출을 원래 순번에 한 번씩만 연결한다. 시간 정보가 없으면 미측정 사유를 보존한다. |

`Ref`가 가리키는 표는 호출에서 고정한 불변 스냅숏이다. 후보가 여러 개면 이전 후보의 `next`를 이어 받아 실물 슬롯이 이중 예약되지 않게 한다. 위 함수들은 새 프레임 루프를 열지 않는다. 기존 스케줄러가 선택한 작업 안에서 영역과 목록을 계획한다. 실제 업로드·제출·수신·퇴거는 호스트와 장치 효과다. 검사에서 실패한 `Result`는 호출 경로와 원인을 유지하고, 현재 던지는 API의 경계에서만 [EngineFault](../../../../packages/rendering/src/ir/fault.ts#L7)로 바꾼다.

## 6. 입력 예제와 타입 반례

```ts
declare const deviceOptions: RendererOptions
declare const world: RenderWorld
declare const delta: SceneUpdate
declare const view: View02
const policy: Policy = {mode:'auto', resolution:'native', trace:'counters',
  limits:{totalBytes:2048*2**20, cacheBytes:128*2**20, workBytes:96*2**20}}
const configured = { ...deviceOptions, execution: policy } satisfies Options02
const updateView = () => view.update({ sceneUpdate: delta, scale: [1,1] })
const move = (parent: Version, version: Version, row: Row<'instances'>) =>
  view.update({ sceneUpdate: {kind:'delta', parent, version,
    rows:[{table:'instances', op:'put', row}] } })
const compare = (id: WorkId, route: Route): Policy => ({
  ...policy, mode:'forced', force:{
    work: JSON.stringify([id.feature, id.implementation, id.pass, id.output]), route
  }
})
// @ts-expect-error 한 요청에 교체할 월드와 증분 변경을 함께 보낼 수 없다
const conflict: Update02 = { world, sceneUpdate: delta }
// @ts-expect-error 참조 영상에서 렌더 배율을 자동으로 낮출 수 없다
const badResolution: Policy = { ...policy, resolution: 'adaptive' }
// @ts-expect-error 강제 실행에는 대상 작업과 경로가 필요하다
const noTarget: Policy = { ...policy, mode: 'forced' }
// @ts-expect-error 메시 데이터는 인스턴스 행이 아니다
const badRow: EditRow = {table:'instances', op:'put', row:world.meshes[0]!}
```

`auto`는 장치 역량과 승인한 비용 범위 안의 경로만 고른다. `forced`는 대상 작업의 경로 하나만 변경하며 나머지 정책과 시각은 실험 명세에 고정한다. `reference`와의 차이는 [공통 보정본](execution-acceptance.ko.md#capture)에 따른다.

형식 검사로 알 수 없는 조건도 있다. 예를 들어 `scale:[2,3]`은 기존 앱에서 유효하므로 이번 실행 정책과 함께 받은 경우에 호스트가 거부한다. 장치별 동시 결합 수와 필터 경계, 권한이 필요한 원본 읽기도 실제로 연결된 계획에서 확인한다.
