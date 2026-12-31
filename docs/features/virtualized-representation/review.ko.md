# 01 · 어떤 기능이 이미 있고 어디서 계약이 깨지는가

[최종 제안](proposal.ko.md) · [원본 77절](original.ko.txt) · [실행 계약](runtime.ko.md) · [인수 시험](acceptance.ko.md)

**조사 범위**  2026-12-31, `main`의 `3d8fe0cf`를 기반으로 한 작업 트리에서 확인했다. 헌법 §14.3, 월드 가상화 제안, 조명·물리·호스트 일부 등 커밋 전 자료가 포함돼 있다. 커밋만 다시 열면 같은 결과를 보장할 수 없다. 아래에서 **소스**는 이 트리의 동작, **재현**은 이번에 실행한 CPU·기록 장치 시험, **기존 실기**는 저장된 관측값, **제안**은 후속 설계를 가리킨다.

[원문](original.ko.txt)은 71,940바이트다. 첨부와 `cmp`로 대조했다. SHA-256은 `579616d739d83048c0e93e7a236121777dd704f06f2ccf63c0ae5647c7bcb91a`이다. 원문에 들어 있는 이미지 주소와 설명용 수치는 그대로 보존했다. 연결된 이미지, 가상 Inspector 화면, 예상 FPS는 성능과 화질 검증 자료에서 제외했다.

<a id="current"></a>

## 1. 원자료에서 찾은 재사용 경로

루트의 Everlight CLI에서 `find guide 'large scale instancing'`, `find guide 'voxel'`, `get api`, `get api --module @everlight/rendering/host`, `describe api far,farVoxel --module @everlight/rendering/features`, `find example --api '@everlight/rendering/features#far'`를 조회했다. 프로젝트 `dist/core/api.json` 형식 3에서 `voxel` 가이드와 `far` 예제 검색은 각각 0건이었다. [공개 진입점](../../../packages/rendering/package.json)에서 [실제 호출](../../../examples/rendering/valley/directory.ts)과 [직접 선언·직렬화 대조](../../../packages/rendering/tests/far-contract.test.ts)까지 확인했다. 아래의 내부 파일은 확장 지점에 관한 근거다. 사용자 코드에는 공개 모듈만 노출한다.

### 세계와 렌더링이 만나는 곳

| 경로와 확인한 사실 | 재사용 범위와 한계 |
| --- | --- |
| [관측과 시점](../../../packages/engine/src/observation/index.ts) · [권한](../../../packages/engine/src/observation/grant.ts) | `observation.pin`은 발급된 권한·범위·세대·필드를 확인하고 생산자 틱의 값을 복사한다. `hold`는 live/public의 한 틱까지다. `observation.valid`로 다시 확인한다. `exact`는 이 읽기의 시점 판정이다. 형상 정밀도나 피복의 증명은 별도로 필요하다. |
| [자산 의존](../../../packages/engine/src/observation/assets.ts) · [공개 경로](../../../package.json) | `observation.dependencies`, `affected`, `transformKey`는 자산 부분 그래프·시간 영향·변환 키를 다룬다. `gltfSources`는 선택한 코어 glTF 바이트 원천을 추적한다. 월드 공간의 이동 전후·필터 여백과 임의의 스캔 파일 해석은 추가해야 한다. |
| [Operation](../../../packages/engine/src/operation/index.ts) · [계획](../../../packages/engine/src/operation/plan.ts) · [Collection](../../../packages/engine/src/operation/collection.ts) | `operation.compile`과 세션, `operation.collection.groupBy`, `summarize`, `reduce`, `sum`으로 분류와 기초 집계를 합성한다. [`collections`](../../../packages/engine/src/collections.ts)는 컴포넌트의 배열·맵 타입이다. 질의 최적화가 GPU 페이지 생성까지 자동 변환해 주지는 않는다. |
| [모델링 산출물 변환](../../../packages/engine/src/operation/geometry-artifact.ts) · [3D Field](../../../packages/engine/src/field/volume.ts) · [거리 규약](../../../packages/engine/src/field/distance.ts) | `operation.geometry.materialize`는 이미 평가한 형상을 모델로 바꾼다. `field.scalar`, `field.vector`, `field.sample`, `field.signedDistance`는 볼륨과 거리 질의의 출발점이다. 2D 지표 [필드 계획](../../../packages/engine/src/field/index.ts)과 구분한다. 밀집 격자를 희소 페이지나 확률 분포로 해석하지 않는다. |
| [Progressive](../../../packages/engine/src/progressive/types.ts) · [Execution](../../../packages/engine/src/execution/types.ts) · [실행 세션](../../../packages/engine/src/execution/session.ts) | `beforeDigest`를 가진 수정과 준비·확정·폐기, 실행 단위별 시계·의존·재시도를 유지한다. 원문의 Progressive IR을 모든 자산의 역의존과 공간 변경을 자동 추적하는 단일 서비스로 가정할 수 없다. |
| [월드 스트리밍](../../../packages/engine/src/streaming/index.ts) · [활성 세션](../../../packages/engine/src/streaming/session.ts) · [물리](../../../packages/engine/src/physics/index.ts) | `streaming.compileStreaming`의 셀 선택과 세션의 활성화·저장을 구분한다. `observation.demand`는 1개 축의 미터 좌표와 선행 거리 계산이다. 일반 뷰 절두체나 충돌 판정은 담당하지 않는다. `physics.cast`, `physics.traceShapes` 등 권위 경로의 판정은 해당 소유자에게 둔다. |
| [월드 바인딩](../../../packages/rendering/src/integration/binding.ts) · [표시 요청](../../../packages/rendering/src/integration/presentation.ts) · [시네마틱](../../../packages/rendering/src/integration/cinematic.ts) | `integration.createWorldBinding`, `integration.openPresentation`으로 확정 입력과 재시도 시점을 유지한다. 생산자 틱과 표시 측 마이크로초는 명시적으로 매핑한다. `openPresentation` 내부의 표시 그룹과 원경의 훅을 합치는 연결은 필요하다. 같은 표시를 두 번 제출하지 않는다. |

### 형상, 선택과 실제 출력

| 현재 경로 | 재사용과 추가 작업 |
| --- | --- |
| [렌더 소스](../../../packages/rendering/src/ir/source.ts) → [합성](../../../packages/rendering/src/ir/compose.ts) → [구현 선택](../../../packages/rendering/src/compile/select.ts) → [계획](../../../packages/rendering/src/compile/plan.ts) | `render.define`, `render.extend`, `render.override`와 구현별 역량 선언을 유지한다. 정적 기능당 구현 선택과 매 시점·소비자별 공간 후보 선택은 주기와 입력이 다르다. |
| [정적 메시 빌더](../../../packages/rendering/src/virtual/builder.ts) → [원천](../../../packages/rendering/src/virtual/source.ts) → [가상 메시](../../../packages/rendering/src/virtual/world.ts) | `geometryBuild.buildVirtualMesh`는 원본 기준 단순화·경계 잠금·이진 분할·개별 디코딩을 제공한다. `host.createVirtualGeometry`는 월드별로 뷰 합집합을 해석하고 색과 그림자가 교체 집합을 공유한다. 변형 인스턴스는 거절한다. 임의 다부모 DAG와 소비자별로 다른 덮개가 이미 된다고 볼 수 없다. |
| [자산별 선택](../../../packages/rendering/src/far/space/assets.ts) · [공간 계층](../../../packages/rendering/src/far/space/hierarchy.ts) · [디렉터리](../../../packages/rendering/src/far/session/hierarchy.ts) | `farSpace.assetForest`와 `assetCut`은 가상 메시 자료를 재사용한다. `farSpace.choose`는 원근·직교 투영, 피복·빛, 가림, 직전 선택, 불완전한 자식의 취소를 다룬다. 자식 수 합과 경계 포함은 검사하지만 원본 ID의 정확한 분할을 증명하려면 별도 근거가 필요하다. |
| [원경 자료형](../../../packages/rendering/src/far/types.ts) · [링크](../../../packages/rendering/src/far/link.ts) · [호스트](../../../packages/rendering/src/far/runtime.ts) | `Form`은 `original / trianglePage / proxy / voxel / impostor / ring`이다. `linkFar`의 사용 목록은 주 뷰 중심이고 `host.bindFarScene`은 한 불변 게시본을 묶는다. `host.createFarSession`은 교체 가능하나 색상 뷰를 요구한다. 공개 호출을 등록해도 새 페이로드를 그리는 경로까지 생기지는 않는다. |
| [브릭 생성과 교차](../../../packages/rendering/src/far/space/brick.ts) · [직렬화](../../../packages/rendering/src/far/space/pages.ts) · [패킹](../../../packages/rendering/src/far/draw.ts) | `farSpace.bakeBrick`은 삼각형과 겹치는 셀과 면 참조를 만든다. `BRK1` 안에 `EVG1` 메시를 넣는다. GPU용 배열은 셀별 범위와 삼각형 데이터를 다시 펼친다. 비어 있는 공간을 건너뛰는 이점과 더 커지는 바이트를 함께 측정해야 한다. |
| [점과 원반](../../../packages/rendering/src/far/space/alternatives.ts) · [실제 그리기](../../../packages/rendering/src/far/draw.ts) | `farSpace.projectPoints`, `splatDisc`, `integrateGaussians`는 투영·원반 교차·깊이순 2D 합성의 CPU 비교 기준이다. `FarAsset`은 `Mesh, Brick, DepthTile`을 받는다. 점 블록의 공급·계층·GPU 합성은 별도이며 이 함수들로 학습된 3D Gaussian 장면 지원을 주장할 수 없다. |
| [피복](../../../packages/rendering/src/far/surface/coverage.ts) · [재질](../../../packages/rendering/src/far/surface/material.ts) · [표본](../../../packages/rendering/src/far/surface/sampling.ts) · [시간](../../../packages/rendering/src/far/surface/time.ts) | `farSurface.areaMip`, `slopeMoments`, `combine`, `statistics`, `stableHash`, `chooseOwner` 등을 재사용한다. `moments`와 `coverage` 페이지 이름과 셰이더 옵션만으로 독립 통계 질의, 유효 방향·공간 상관, 타일 생성과 이기종 자동 전환이 완성되지는 않는다. |
| [GPU 선택](../../../packages/rendering/src/far/session/selection.ts) · [가림 증명](../../../packages/rendering/src/far/session/depth.ts) · [보조 소비자](../../../packages/rendering/src/far/surface/consumers.ts) | CPU가 방문한 제한된 부모와 말단 자식 조합에 GPU 선택을 쓴다. 직교·모호한 대안은 이 경로에서 제외한다. 보조 그림자·프로브는 삼각형 계열을 받는다. `reflection`이라는 타입만으로 임의 반사 경로를 보증할 수 없다. |
| [조명 캐시](../../../packages/rendering/src/lighting/cache.ts) · [변경 영향](../../../packages/rendering/src/lighting/cache-edits.ts) · [오프라인 프레임](../../../packages/rendering/src/offline/frame.ts) | 조명은 세대·의존·읽기/쓰기 뱅크와 이동·그림자 영역을 자체 관리한다. 최상위에서 메모리와 기한을 함께 예약한다. 오프라인은 `world.virtualGeometry`를 거절한다. 완전한 상주 삼각형과 [화면 밖 2차 광선](../../../packages/rendering/src/offline/policy.ts)을 준비하거나 미지원으로 둔다. |

### 한 페이지를 세 번 예약할 위험

| 경로 | 주소, 수량과 진전 조건 | 제안한 경계 |
| --- | --- | --- |
| [`virtual/residency`](../../../packages/rendering/src/virtual/residency.ts) | 루트·형제·진행 중인 **인코딩 바이트**와 병렬 읽기 | 독립 가상 메시에는 그대로 쓴다. 혼합 경로는 메시 디렉터리·코덱만 재사용해 같은 본문에 이 캐시를 또 열지 않는다. |
| [`far/session/pages`](../../../packages/rendering/src/far/session/pages.ts) | `source, revision, manifest, part, address, bake`로 묶고 길이·내용을 검증한다. `begin`에서 분할 준비하며 선택된 항목을 고정한다. | 혼합 경로의 읽기·디코딩·수요 병합을 맡는다. `stage`가 선택적이므로 `transferred`와 GPU 실제 쓰기를 구분한다. |
| [`observation.pagePool`](../../../packages/engine/src/observation/pages.ts) | 권한 등급과 산출물·페이지·품질별 물리 임대, 4바이트 정렬, 전체 전송권·게시·완료 표식 | 물리 범위별 수명 소유자로 연결한다. 분할 준비와 전체 전송권을 직접 연결하면 작은 예산에서 정지한다. [단일 소유와 분할 계약](runtime.ko.md#residency)이 필요하다. |
| [장치 저장소](../../../packages/rendering/src/host/storage.ts) · [업로드 큐](../../../packages/rendering/src/host/uploads.ts) · [표시 그룹](../../../packages/rendering/src/integration/group.ts) | 실제 할당·큐 쓰기·여러 뷰의 수락을 처리한다. `advance`는 잔여량보다 큰 최소 한 조각을 쓸 수 있고 `now`는 겹치는 예약을 먼저 끝낸다. | 엄격한 표시별 상한은 **쓰기 전** 예약과 비활성 범위가 필요하다. 수락만으로 GPU 사용 종료를 추정하지 않는다. |

<a id="evidence"></a>

## 2. 반례를 이용한 두 번째 검토

### 재현 A · 물체 크기와 허용 오차

원문 §33의 10 m 물체, 시선축 거리 150 m, 수직 시야각 60°, 높이 1,080 px에서 정면 평면의 높이는 `1080 × 10 / (2 × tan(30°) × 150) = 62.354 px`다. 이 값에서 어떤 형식이 적합한지는 결정되지 않는다. 같은 거리·반지름 5 m에서 길이 오차 0.1 m인 대리 형상을 기존 선택기에 넣었다. 비용 2와 5는 비교 순서용 입력이다.

| 높이 | 원본 준비 | 대리 오차 상한 | 선택 결과 | 다음 수요 |
| ---: | --- | ---: | --- | --- |
| 1,080 | 예 / 아니요 | 0.944331 px | `proxy · bounded` | 없음 |
| 2,160 | 예 | 1.888662 px | `original · exact` | 없음 |
| 2,160 | 아니요 | 1.888662 px | `proxy · overLimit` | `m` |

1 px은 이 반례용 한도다. Graphics v3의 0.75 px 기준을 적용하면 FHD에서도 0.944331 px은 초과다. 따라서 `overLimit`을 시각적으로 그려 둔 상태와 인수 통과를 분리한다.

**추가 반례**  FHD에서 후보 비용 쌍 `[미정, 미정]`, `[4, 미정]`, `[4, 8]`을 주면 이력 없는 첫 선택은 각각 원본, 원본, 대리 형상이다. 실제로 `choose`는 상주 후보의 비용이 모두 유한할 때만 비용순을 적용한다. 반대로 비용 1인 대리 형상만 빠지고 비용 100의 원본이 충분하면 `needs=[]`다. 품질 회복과 미래의 비용 절감을 별도 수요로 나눈 근거다. 매번 빠진 후보를 다 읽는 방식은 피한다.

### 재현 B · 메모리, 피복과 분산

- 정점 `(0,0,0), (1,0,0), (0,1,0)`, 법선 `+Z`인 삼각형 하나를 패킹했다. 일반 메시 144 B에 비해, 8³ 브릭은 면 참조 43개·BRK1 544 B·GPU용 패킹 9,024 B, 16³은 151개·1,856 B·68,096 B였다. [패킹 식](../../../packages/rendering/src/far/draw.ts)은 브릭에 대해 `16 × (3 + n³ + 면 참조 수) + 32 × 인덱스 수` 바이트다. 작은 입력에서의 배열 길이다. 실제 할당량·전송률·일반 장면의 손익분기와 구분한다.
- 각 층이 네 광선 중 두 개를 막는 경우를 비교했다. `farSpace.jointCoverage([3,3],4)`의 투과는 0.5, `[3,12]`는 0이다. 두 층의 피복률 0.5를 독립으로 보고 계산한 0.25는 어느 쪽에도 맞지 않는다. 공통 광선의 결합 근거가 없으면 완전 가림을 선언할 수 없다.
- 동일 기저에서 기울기 `(0,0)`, `(2,0)`의 질량을 1과 3으로 주었다. `farSurface.combine` 후 `statistics`의 평균은 `(1.5,0)`, 공분산 `(xx,xy,yy)=(0.75,0,0)`이다. 자식 분산 0 두 개의 평균은 집합의 분산을 잃는다.

### 재현 C · 관측과 상주의 시간 단위

`live` 입력을 세대 1, 판 42, 허용 구간 `[0,20)`, `at=8`, `committedThrough=10`으로 고정했다. `latest=8,9,10`을 순서대로 넣은 `observation.pin`은 `exact, hold, cine.notReady`였다. 표시 주기 수로 이 차이를 계산하지 않는다. 원본이 제거된 틱의 ID·충돌처럼 오래된 값이 금지되면 한 틱의 `hold`도 거절한다.

9바이트 페이지에 대해 `observation.pagePool`은 12 B를 예약한다. `begin(lease,4)`는 `cine.budget`과 `sent=0`, `begin(lease,12)`는 12 B 전송권을 반환했다. 같은 길이의 `coverage` 루트를 원경 내부 `pageStore`에 넣고 `uploadBytes=4`, `stage` 미연결로 읽은 뒤 `flush`와 `begin` 세 번을 실행했다. 누적 카운터는 `0 → 4 → 8 → 9`, 조회 가능 여부는 `거짓 → 거짓 → 거짓 → 참`이었다. 장치 쓰기 없이도 카운터가 증가했다. 두 개의 준비 판정을 그대로 중첩할 수 없다.

### 재현 D · 원반 한 장의 넓이와 실제 표본 수

150 m 앞, 광축에 수직인 반지름 7.5 cm 원반 하나를 네 픽셀이 만나는 지점에 놓았다. `farSpace.projectPoints`로 계산한 투영 반지름과 네 픽셀 중심에서 `farSpace.splatDisc`를 호출한 결과를 비교했다.

| 격자 | 반지름 | 원반의 투영 면적 | 픽셀 중심의 적중 수 |
| --- | ---: | ---: | ---: |
| 1920×1080 | 0.467654 px | 0.687066 px² | 0 |
| 3840×2160 | 0.935307 px | 2.748265 px² | 4 |

광선 하나당 이진 판정으로 그리면 FHD에선 사라지고 4K에선 면적보다 크게 보일 수 있다. CPU 교차 연산과 가정한 표본 위치의 결과다. 실제 장치의 래스터 결과와 구분한다. 표면 표본은 발자국을 적분하고, 점 선택은 원표본으로 수행하며, 완전 가림은 별도 증명을 요구하는 이유다.

<details>
<summary>재현 A~D의 최소 입력 · 루트에서 Node.js 22.16.0, tsx, 소스 직접 실행</summary>

아래를 `node --import tsx --input-type=module`의 표준 입력으로 실행할 수 있다. C의 `pageStore`는 내부 동작 확인용이다. 제품 API로 사용하지 않는다.

```js
import { farSpace } from '@everlight/rendering/host'
import { farSurface } from '@everlight/rendering/features'
import * as host from '@everlight/rendering/host'
import * as observation from './packages/engine/src/observation/index.ts'
import * as pages from './packages/rendering/src/far/session/pages.ts'

const eye = h => ({ camera: { position: [0,0,0], rotation: [0,0,0,1],
  fov: Math.PI/3, near: 0.1 }, size: [h*16/9,h] })
const root = { id:'a', count:1, center:[0,0,-150], radius:5 }
const policy = { errorPx:1, maxCoverDelta:0.02, maxLightDelta:0.03 }
function compare(h, missing, costs) {
  const base = { areaDelta:0, lightDelta:0 }
  const candidates = [
    { ...base, form:'proxy', errorM:0.1, pages:['p'], cost:costs[0] },
    { ...base, form:'original', errorM:0, pages:['m'], cost:costs[1] }
  ]
  const cut = farSpace.choose([{ ...root, candidates }], eye(h), policy,
    { resident: id => id !== missing })
  console.log(h, missing, farSpace.spaceProjection(eye(h))(root).errorPx(0.1),
    cut.draws[0].candidate.form, cut.draws[0].status, cut.needs)
}
for (const h of [1080,2160]) for (const id of ['none','m']) compare(h,id,[2,5])
for (const pair of [[],[4],[4,8]]) compare(1080,'none',pair)
compare(1080,'p',[1,100])
const mesh = { id:'tri', positions:Float32Array.of(0,0,0,1,0,0,0,1,0),
  normals:Float32Array.of(0,0,1,0,0,1,0,0,1), indices:Uint32Array.of(0,1,2) }
console.log(host.packFarAsset(mesh).words.byteLength)
for (const size of [8,16]) {
  const b = farSpace.bakeBrick(mesh,size)
  console.log(size,b.faces.length,farSpace.encodeBrick(b).byteLength,host.packFarAsset(b).words.byteLength)
}
for (const layers of [[3,3],[3,12]]) console.log(farSpace.jointCoverage(layers,4))
console.log(farSurface.statistics(farSurface.combine([
  farSurface.slopeMoments([0,0],1),farSurface.slopeMoments([2,0],3)
])))
const grant = observation.authorize({id:'g',scope:'grove',generation:1,fields:['cover'],span:[0,20]})
for (const latest of [8,9,10]) {
  const r = observation.pin({source:'live',scope:'grove',generation:1,revision:42,
    at:8,committedThrough:10,values:{cover:0.5},latest},grant)
  console.log(r.ok ? r.value.quality : r.error.code)
  if (r.ok) r.value.release()
}
const data = Uint8Array.from({length:9},(_,i)=>i)
const digest = await host.farPageDigest(data)
const pool = observation.pagePool('dev',12)
const l = pool.reserve({grantClass:'g',artifactDigest:digest,output:'coverage',
  page:'a',quality:'test',bytes:9},grant).value
console.log(pool.stats().used,pool.begin(l,4),pool.begin(l,12))
const store = pages.pageStore({...host.farLimits,uploadBytes:4},{})
const source = {key:'grove',revision:42,manifest:'m42'}
const page = {address:'a',source,part:'coverage',bake:'v1',bytes:9,decodedBytes:9,digest}
store.add({source,roots:[page],read:async()=>data})
store.schedule([])
await store.flush()
for (let i=0;i<=3;i++) {
  if (i) store.begin()
  console.log(store.stats().transferred,!!store.lookup(page))
}
store.close()
pool.lose()
grant.revoke()
const center = [0,0,-150], radius = 0.075
for (const h of [1080,2160]) {
  const [{radiusPx:r}] = farSpace.projectPoints([{id:'s',center,radius}],eye(h))
  const f = h / (2 * Math.tan(Math.PI/6))
  let hits = 0
  for (const x of [-0.5,0.5]) for (const y of [-0.5,0.5]) {
    const ray = { origin:[0,0,0], direction:[x,y,-f] }
    if (farSpace.splatDisc(ray,center,[0,0,1],[1,0,0],[radius,radius])) hits++
  }
  console.log(h,r,Math.PI*r*r,hits)
}
```

</details>

<a id="valley"></a>

### 기존 실기 재집계 · 가장 먼저 줄일 비용

[Graphics v3의 전송 기록](../graphics/v3/verification/03/valley-tiles.ndjson)은 Apple M1 Max, Chrome 159.0.8154.113에서 A0·B0·C120·C480·D240을 두 API, 두 격자로 관측한 주 뷰 20행이다. [당시 보고](../graphics/v3/delivery.ko.md#results)와 각 행의 `metrics`를 대조했다. 아래 비중은 각 행의 `render.far.assetBytes / render.far.bytes` 최솟값과 최댓값이다.

| API | 첫 전송 B | 자산 비중 | `overLimit` 노드 | 16 MiB 초과 |
| --- | ---: | ---: | ---: | ---: |
| WebGPU | 63,262,828~71,282,556 | 76.34~78.94% | 2,624~4,118 | 10/10 |
| WebGL 2 | 63,215,512~71,232,844 | 76.26~78.88% | 2,624~4,118 | 10/10 |

모든 행에서 `unknown + invalid = 0`이었지만 허용 오차를 넘긴 선택이 남았다. [장면 디렉터리](../../../examples/rendering/valley/directory.ts)는 빈 페이지 목록으로 직접 페이로드를 제공할 수 있고 [원경 업로드](../../../packages/rendering/src/far/draw.ts)는 자산, 배치, 인스턴스, 선택용 자료를 직접 쓴다. 이 경로를 포함하지 않은 상주 예산 검사는 첫 전송을 통제하지 못한다. 같은 본문을 그대로 나누더라도 `ceil(render.far.bytes / 16,777,216)`은 4~5회다. 이를 표시 지연 예측으로 쓰지 않는다. **먼저 완전한 저비용 루트를 제공하고, 첫 유효 화면까지 걸린 시간과 원품질 회복까지 걸린 시간을 따로 재야 한다.** 보조 뷰와 전체 렌더러 비용은 주 뷰 값에 포함됐다고 가정하지 않는다.

### 원문 수치 검산

§59의 가정대로 원경 9,800,000개 중 15%를 1,000개씩, 85%를 10,000개씩 묶으면 복셀 1,470개와 통계 833개다. 합계는 `10,000 + 190,000 + 1,470 + 833 = 202,303`이다. 원문의 202,304는 자바스크립트에서 `Math.ceil(9800000 * (1 - 0.85) / 1000)`이 1,471이 되는 것으로 재현할 수 있다. 작성 원인은 미확인이다. 반올림한 49.4배는 유사하나 이질적인 평가 단위를 센 값이다. 가시 표본 수, 중첩 픽셀, 읽기·쓰기, 대체 준비와 장치 실행 시간은 각각 검증한다.

## 3. 직접 실행한 회귀 검사

저장소 루트의 zsh에서 다음 두 묶음을 실행했다. 첫 묶음 172개와 두 번째 80개가 각각 통과했다. 실패·건너뜀·취소는 모두 0개다.

```sh
node --import tsx --test --test-concurrency=2 --test-reporter=spec packages/rendering/tests/far-*.test.ts packages/rendering/tests/virtual-*.test.ts packages/rendering/tests/{group,integration}.test.ts tests/cinematic/{observe,observe-fence}.test.ts tests/{execution-clock,progressive,modeling-distance-volume}.test.ts
node --import tsx --test --test-concurrency=2 --test-reporter=spec examples/rendering/valley/*.test.ts packages/rendering/tests/hybrid-lighting/*.test.ts tests/operation.test.ts
```

현재 구현의 선택·브릭·통계 연산·그룹·관측·실행·편집·모델링·조명과 기록 장치 계약까지의 근거다. 새 설계의 실행, 전체 저장소 빌드, 브라우저, GPU 시간·상주량·표시 화질은 이번에 검증하지 않았다.

<a id="disposition"></a>

## 4. 원문을 다시 검토한 결과

| 원문 절 | 판정 | 채택할 내용과 바꾼 이유 |
| --- | --- | --- |
| 1~5, 75~77 | 유지 | 네 책임을 구분한다. [확정된 헌법 §14.3](../../../rules/constitution/README.md#143-표현-독립성-representation-independence)이 우선이다. 선언은 변환의 원본이 될 수 있고 실행 중 상태의 권위는 소유자에게 있다. |
| 6~10 | 수정 | 종류 이름 대신 출력·보존 속성·허용 손실을 비교한다. 표본, 광학 분포, 원본 ID는 서로 다른 계약이다. 캐시 키에서 관측 권한, 콘텐츠, 게시 판, 물리 슬롯을 분리한다. |
| 11~14, 41~46 | 통합 | 공통 등록·정규화·그래프·스케줄러 신설을 제외한다. 공개 버전 호출과 변환 의존을 함께 검사하고 순수 계산·실제 효과·시간 피드백을 분리한다. |
| 15~19 | 부분 채택 | 정적 메시 트리·경계·기존 브릭은 즉시 활용한다. 점만 있는 원본과 메시 없는 복셀을 독립 시험한다. DAG, 소프트웨어 래스터 확대, SVO 전체 상주, 자동 형상 복원은 비용과 오류가 확인된 경우에 한한다. |
| 20~29 | 독립 채택 | 통계는 별도로 주소를 갖고 계층 집계·직접 질의·생성·퇴거할 수 있다. 첫 범위는 피복·기울기·선형색과 방향별 검증이다. 결합 광선, 상관과 주파수 증거가 필요한 이유를 시험한다. 전역 Fourier 합성이나 모든 분포 상주는 보류한다. |
| 30~35 | 수정 | 단일 가중 점수를 필수 조건, 품질 한도, 한계 비용의 순서로 구체화한다. 전환은 공간 소유·재질·광학층·시간을 구분한다. 현재 쓸 집합과 다음에 준비할 집합을 나눈다. |
| 36~40 | 통합 | 물리 임대와 비동기 읽기를 분리한다. 절차 생성은 같은 입력에서 비교 가능한 공급 경로로 둔다. 원격 계산과 영구 저장은 표준 요청과 취소·버전 검증이 마련된 뒤의 어댑터다. |
| 47~53 | 축소 | 생성·통계·가상화용 최상위 함수 일괄 도입을 제외한다. `far`, `field`, `operation`, `observation`, 기존 버전 호출과 장치 기능을 사용한다. 실제로 빠진 의미만 새 규격으로 시험한다. |
| 54~57 | 통합 | [계획 설명](../../../packages/rendering/src/compile/inspect.ts), [실행 관측](../../../packages/rendering/src/host/inspect.ts), [제출 근거](../../../packages/rendering/src/integration/evidence.ts)를 선택 사유로 잇는다. 원문의 CLI·가상 숫자를 현행 기능으로 문서화하지 않는다. |
| 58~63 | 수정 | 공통 입력에서 개별 형식과 조합을 한 요인씩 교체한다. 참조 원본이 없는 입력의 오차는 미확인으로 둔다. 표시 간격, GPU 시간, 준비 지연과 메모리를 독립 보고한다. |
| 64~70 | 재배치 | 기초 선택과 공동 예산을 먼저 검증한다. 통계는 P1부터, 점 원본은 P2에서 다룬다. 다중 뷰·월드 격리는 P0의 불변식이다. 최적화는 기초 기능 이후다. |
| 71~74 | 구체화 | 장치 역량별 실행 방법, 한도 초과, 지연·회수·권한 상실과 WebGL 2의 동등한 관측 조건을 [실행 계약](runtime.ko.md#device)에 명시한다. |

<a id="primitive"></a>

## 5. 마지막 검토 · 새 기본 연산이 필요한가

먼저 `operation.collection.filter`와 `farHierarchy`의 `visibility.allowed`에 필수 속성 목록을 연결할 수 있다. 그러나 `coverage`가 같은 실수여도 **표면적 가중치와 특정 방향의 투영 피복은 다른 값**이다. 방향, 측도, 시점, 소유 범위, 오차의 근거가 합성 중 바뀌면 단순 이름 필터는 잘못된 후보를 통과시킨다. 이 상황을 각 구현의 비공개 콜백으로 처리하면 선언에서 이유와 출처를 추적할 수 없다.

| [§5.1](../../../rules/constitution/README.md#51-기본-연산의-설계-원칙) | `observation.match` 후보를 남길 조건 |
| --- | --- |
| 원자성 | 한 관측 요구와 한 공급 규격의 호환성만 평가한다. 점수·예약·배치 변경은 별도로 수행한다. |
| 독립성 | 화면 없는 시간·단위 질의에도 적용한다. 카메라와 메모리 객체 없이 실행한다. |
| 합성 가능성 | 결과에서 충족·결손 속성과 변환 경로를 읽어 다시 필터·조인·진단에 연결한다. |
| 직교성 | 입력의 권한 발급, 선택 최적화, GPU 완료를 대행하지 않는다. |
| 비중복성 | 서로 다른 두 소비자가 동일하게 요구하는 의미 대조만 남긴다. 기존 포트 호환·조건식의 합성으로 표현되면 그 합성에 이름만 붙인다. |
| 예측 가능성 | 근거 없는 손실은 필수 조건에서 탈락한다. 같은 정규화 입력은 같은 사유 집합을 돌려준다. |
| 분석 가능성 | 속성별 스키마, 읽은 경로, 변환 버전, 적용 도메인과 판정 사유를 직렬화할 수 있다. |

**최종 판단**  코어 기본 연산 추가는 현 단계에서 권고하지 않는다. 당장은 위 대조를 공개된 조건·단위·스키마의 합성으로 시험하고, 새 표현을 추가할 때 코어의 종류 분기를 수정해야 한다면 확장 계약을 재검토한다. 원경 형식 전용 패킹과 셰이더는 도메인 안에서 계속 특화할 수 있다.
