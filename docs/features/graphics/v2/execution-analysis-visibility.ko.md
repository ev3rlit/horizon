# Graphics v2 01 Ultra · 가시성, 래스터와 혼합 표면

[전체 시스템 분석](execution-analysis.ko.md) · [문제 06~09](execution-proposal.ko.md#problems) · [원본 해상도 조건](execution-validation.ko.md#native)

**선행 과제는 가림 판정을 켜도 먼저 그린 물체의 깊이가 보존되도록 하는 일이다.** `main`에서 공용 메시와 지형·해석적 표면을 합성한 64가지 기록 장치 시험 중 12가지에서 같은 프레임의 깊이를 두 번 지우는 명령을 확인했다. 가시성 목록이 잘 만들어져도 이 상태에서 표면과 빛이 잘못 합쳐질 수 있다.

이 문서의 소스 링크는 `main`의 `a5979b3c` 기준이다. **갤러리**로 표시한 인라인 경로는 `44408579`의 원본이며 `git show 44408579:경로`로 확인한다. 아래의 확장 방향과 시험 기대값은 02에서 검토할 안이다.

<a id="depth"></a>
## 07·09. 조기 깊이를 잃는 조합

[일반 메시](../../../../packages/rendering/src/features/geometry/index.ts#L114)는 조기 패스에서 `scene.depth`의 `occluder` 단계를 0으로 지우고 후기 패스에서 `opaque` 단계로 이어 쓴다. [지형](../../../../packages/rendering/src/features/terrain/draw.ts#L250)과 [opaqueHit](../../../../packages/rendering/src/features/frame/hit.ts#L37)는 각각 혼자서도 장면을 시작할 수 있어 `opaque`에 `clear: 0`을 선언한다.

[alignDepth](../../../../packages/rendering/src/compile/plan.ts#L535)는 같은 자원·단계·레이어의 교환 가능한 쓰기 중 하나라도 초기값을 갖는다면 모두 `replace`로 바꾼다. [loadRule](../../../../packages/rendering/src/compile/plan.ts#L890)은 이때 **같은 단계**에 먼저 쓴 형제가 있어야 `load`를 선택한다. `occluder`는 이전 단계라 이 조건에 들지 않는다. [실행 시 재판정](../../../../packages/rendering/src/compile/schedule.ts#L917)과 [장치 제출](../../../../packages/rendering/src/host/execute.ts#L257)을 거친 명령에도 같은 문제가 남는다.

| 입력 | 두 해상도 합계 | 같은 깊이 텍스처의 쓰기 명령 |
| --- | ---: | --- |
| 컴퓨트 가능, 가림 켬, 지형·해석적 표면 중 하나 이상, 선행 깊이 끔 | 6 | `drawEarly`에서 clear → `drawLate`에서 다시 clear |
| 위 조건에서 선행 깊이 켬 | 6 | `depthEarly.solid`에서 clear → `depthLate.solid`에서 다시 clear |
| 컴퓨트 가능, 가림 켬, 일반 메시만 | 4 | 처음에만 clear, 이후 load |
| 가림 끔 또는 컴퓨트 미지원 | 48 | 처음에만 clear, 이후 load |

[checkFrame](../../../../packages/rendering/src/features/frame/check.ts#L50)은 64개를 모두 허용했다. 시작 깊이 값과 비교 연산, 같은 피처의 후속 표면 쓰기를 검사하지만 단계 간 실제 초기화 횟수는 별도로 확인해야 한다. 기존 [혼합 표면 시험](../../../../packages/rendering/tests/graphics-final-frame-ground.test.ts#L21)은 `occlusion: false`다. 갤러리 `packages/rendering/src/features/geometry/resolve.ts:17`이 자체 clear를 생략하는 조치도 다른 작성자가 넣는 clear까지 통제하지 못한다.

**02 검토안.** 같은 뷰·깊이 판·레이어에서 보존할 단계 관계를 선언하고 그 프레임의 첫 실제 작성자만 초기화하도록 계획과 스케줄에 같은 규칙을 적용한다. 다른 용도로 재사용하는 텍스처의 명시적 초기화는 유지한다. 조기 패스 생략·빈 목록·컷·작성 순서 변경 때도 검사한다. 앞쪽 상자와 뒤쪽 지형이 겹치는 픽셀에서 역깊이, 소유자, G-buffer, 그림자와 모션을 전체 평가와 대조해야 한다. 이번 관찰은 명령 수준이며 실제 누락 픽셀 수는 미측정이다.

<a id="demand"></a>
## 07. T2가 소비자별로 선별하고 T3가 페이지를 함께 보관한다

| 현행 입력과 호출 | 확인한 범위 | 합성할 범위 |
| --- | --- | --- |
| [geometry](../../../../packages/rendering/src/features/geometry/index.ts#L79) → `levelSelection` → [twoPhaseCulling](../../../../packages/rendering/src/features/geometry/occlusion.ts#L35) 또는 `cullInstances` | 컴퓨트 경로는 옵션에 따라 이전 깊이에 가려진 인스턴스를 보류하고 이번 깊이로 다시 검사한다. 호스트 경로는 절두체와 LOD를 적용한다. `prepass` 기본값은 꺼짐이다. | 카메라별 후보와 보류 목록을 유지한다. 가상화·가림·선행 깊이의 선택 근거를 독립 기록한다. |
| [terrainHost](../../../../packages/rendering/src/features/terrain/host.ts#L198) → `choosePatches` → [patchList](../../../../packages/rendering/src/features/terrain/draw.ts#L61) → `terrain.draw` | 패치가 예산에 안 맞으면 허용 오차를 1.25배씩 늘려 재시도한다. 호스트가 패치와 절두체 평면을 대조한다. 현재 지형은 일반 메시의 조기 가림 깊이를 만들지 않는다. | 요청·실제 `render.terrain.pixelError`를 비교한다. 4K에서 같은 픽셀 오차가 더 많은 패치를 요구하면 선별 비용과 메모리를 공개하고 초과를 기록한다. |
| [지형 그림자](../../../../packages/rendering/src/features/terrain/index.ts#L301)와 [메시 그림자](../../../../packages/rendering/src/features/shadow/cascaded.ts#L240) | 캐스케이드별 평면·갱신 조건을 각각 사용한다. [terrain.shape](../../../../packages/rendering/src/features/terrain/draw.ts#L107)는 카메라와 그림자의 정점 변위를 공유한다. | 카메라 밖 물체도 광원·반사 프로브·수면·다른 뷰의 조합에서 검사한다. 변형·이전 위치·젖은 표면의 반사 범위를 소비자별로 확장한다. |
| 갤러리 `examples/rendering/demos/scene.ts:24–45`, `coast.ts:116`, `expedition/index.ts:192` | 공통 장면은 `frame.geometry`가 있을 때 가림을 켠다. D08은 명시적으로 끄고 D19·D20은 가상화 스트림을 공급하지 않는다. | D01과 같은 가림 처리를 일반 형상에도 독립 적용한다. D08은 지형과 메시의 깊이 연동, D19·D20은 이동에 따른 후보 목록 갱신을 함께 비교한다. |

**선언과 합성 후보** · 아래 식은 기존 [목록과 간접 그리기](../../../../packages/rendering/src/features/common/culling.ts#L22)를 확장하는 의미다. 패스에 카메라별 예외 코드를 넣지 않고 입력·출력의 공간과 판본을 명시한다.

```text
소비자 = (뷰 또는 광원·프로브, 투영, 원본 크기, 시각, 판본, 용도)
후보[소비자] = 경계 검사(불변 원본, 현재 변형, 소비자) → 화면 오차로 상세도 선택
수요[소비자] = 현재 깊이로 재검사(이전 깊이로 예측(후보), 조기 불투명 표면)
공유 요청 = 자산·판본·페이지별로 모든 소비자 수요를 합치고 우선순위의 최댓값을 선택
그리기[소비자] = 완전한 상주 집합 선택(수요[소비자], 공개된 페이지 판) → 해당 소비자의 작업 목록
```

- [역깊이 피라미드](../../../../packages/rendering/src/features/geometry/pyramid.ts#L107)의 셀은 가장 먼 값인 최솟값을 담는다. 물체의 가장 가까운 역깊이가 덮는 모든 셀의 최솟값보다 **작을 때만** 제거한다. 동률·근평면 교차·빈 깊이·경계 불명은 남긴다. 지터, 변위, 지형 이음매와 이동에 필요한 여유를 보존한다. 법선 원뿔 제거는 단면이고 변형 후에도 보수적임이 입증된 메시릿에만 추가한다.
- 같은 프레임의 순환을 막으려면 이력 없이도 그릴 수 있는 조기 불투명 목록을 먼저 확정한다. 그 깊이로 나머지 후보를 검사해 후기 목록을 더한다. [마스크 깊이](../../../../packages/rendering/src/features/geometry/draw.ts#L197)는 실제 알파·전환 판정이 필요하다. 투명체를 불투명 차폐물로 쓰지 않는다. 두 번째 카메라와 그림자에는 각각 자신의 투영을 쓴다.
- 갤러리 `examples/rendering/demos/outcrop/index.ts:118`의 D01은 적응형 5px·최대 2.75MiB를 쓴다. `player.ts:39–56,137`이 뷰별 내부 크기로 `stream.resolve`를 호출하고 제출 뒤 `feedback`을 모은다. WebGL 2는 CPU 선택과 하드웨어 래스터를 쓴다. WebGPU는 CPU 선택·GPU 순회·하이브리드를 대조할 수 있다.
- 갤러리 `packages/rendering/src/features/geometry/hierarchy.ts:88–168`의 GPU 순회는 배치마다 한 호출이 트리를 순서대로 검사한다. 절두체 밖이면 투영 오차가 0이어서 적응형 세분화를 멈춘다. `geometry/index.ts:209`는 카메라의 선택을 프로브·그림자에도 적용한다. 화면 밖 바위가 강에 크게 반사되는 경우에 별도 상세도 수요를 낼 수 있어야 한다.
- 갤러리 `packages/rendering/src/virtual/gpu.ts:71–105`는 같은 세대의 요청 점수를 뷰별 최댓값으로 모으지만 선택 통계는 첫 유효 보고서에서 읽는다. `virtual/residency.ts:76–115`의 묶음 게시와 예약 바이트를 재사용한다. 자식 일부 누락 시 온전한 부모를 유지하고 미충족 오차를 기록한다. 늦은 피드백은 다음 로딩에만 쓰고 마지막 GPU 소비가 끝난 뒤 회수한다.

<a id="sparse"></a>
## 06·08. T5가 하드웨어와 전용 래스터의 실제 작업량을 줄이는 조건

갤러리 `packages/rendering/src/features/geometry/raster.ts:61–108`은 65,536개 스레드가 픽셀 전체를 나눠 지운 **뒤에** 적격 페이지를 고른다. `occlusion.ts:55`는 전용 경로로 보낸 슬롯을 일반 Hi-Z 검사에서 제외한다. `raster.ts:118–211`의 깊이·소유자 패스는 이미 압축한 클러스터 수로 간접 실행한다. `resolve.ts:116–135`는 전체 화면에서 소유자를 읽고 유효한 표면에만 재질을 복원하며 이웃 미분 후 빈 픽셀을 버린다.

갤러리 `docs/features/graphics/v1/demos/gpu-geometry.ko.md`의 FHD 정지 순방향 마지막 보고는 하드웨어 깊이 검사 전 53,505픽셀을 덮었다. 이는 2,073,600픽셀의 2.58%다. 픽셀당 8바이트의 초기화 대상은 FHD 15.82MiB, 4K 63.28MiB다. 덮인 픽셀이 흩어지면 거의 모든 타일을 건드릴 수 있어 이 비율로 절감률을 계산할 수 없다.

1. **선별.** 현재 조기 깊이와 투영 경계로 완전히 가려진 후보를 뺀다. 갤러리의 16비트 슬롯·삼각형 인코딩과 강체·불투명·단면·표준 재질 조건을 유지한다. 근평면 교차, 변위, 양면·마스크, 변형 메시, 미지원 프로그램은 하드웨어에 남긴다.
2. **타일 목록.** 보수적인 삼각형 화면 경계로 타일별 개수 → 누적 시작점 → 인덱스 쓰기 → 중복 없는 활성 타일을 만든다. 예시로 16×16이면 FHD는 120×68개, 4K는 240×135개다. 끝 타일을 실제 크기로 자른다. 목록이 넘치면 부분 목록을 폐기하고 해당 범위를 전부 처리한다. 이때 이미 선택된 하드웨어와의 중복 그리기를 막는다.
3. **쓰기 순서.** 타일별 세대와 압축된 저장 위치를 매핑하고 초기화 패스를 마친 뒤 깊이 최댓값, 동일 깊이의 소유자 최댓값 순으로 실행한다. 새 패스 사이의 읽기·쓰기를 선언한다. 이전 세대·해상도·뷰의 소유자를 읽지 않는다. 세대 순환은 전체 무효화한다. 슬롯 재배치로 동률 결과가 달라지면 안정된 원본 ID와의 대응을 검사한다.
4. **복원.** [간접 실행 표현](../../../../packages/rendering/src/ir/types.ts#L301)과 [WebGPU 디스패치](../../../../packages/rendering/src/device/webgpu/device.ts#L591)를 활용한다. 초기화·래스터는 활성 목록을 쓰고 복원은 활성 사각형을 간접 그리는 안을 검토한다. 2×2 미분 이웃, 원근 보정, UV 기울기·밉, 거칠기, 이전 변환과 깊이를 보존한다. 인접 타일의 빈 셀은 현재 판의 명시적 빈 값으로 읽는다.
5. **선택과 반례.** T7이 후보·활성 타일·빈 셀·실제 복원·최종 깊이 통과 수, 목록 작성·보관·동기화 비용을 분리한다. 희소·밀집·빈 화면, D07 철망, 경계 동률과 급회전에서 전체 평가와 비교한다. WebGL 2는 CPU 목록과 기존 래스터로 같은 가시성을 유지한다. 양쪽 모두 배율 1을 유지하며 타일당 한 색으로 확대하지 않는다.

<a id="passage"></a>
## 09. Passage에서 재사용할 계산과 분리할 계산

갤러리 D13은 `examples/rendering/demos/app.ts:83–92`에서 별도 iframe의 너비·API·재생 조건을 정한다. 부모에만 넣은 진단 옵션은 자식에서 선택됐다고 볼 수 없다. 그 판의 `examples/passage/scene.ts:158–170`은 여행자 WGSL을 `expose`에 직접 합친다. `main`의 [장면](../../../../examples/passage/scene.ts#L165)은 [스키닝한 여행자](../../../../examples/passage/traveller.wgsl#L9)와 [별도 그림자·표면](../../../../examples/passage/figure.ts#L63)을 사용한다. [월드의 메시 배열](../../../../examples/passage/scene.ts#L42)이 비어 있어도 그리는 형상은 있다. 두 판의 시간을 직접 비교하면 캐릭터 변경까지 섞인다.

| 기존 계산 | 공용 엔진 연결과 보존할 조건 |
| --- | --- |
| [survey](../../../../examples/passage/scene.ts#L133)로 지형과 패턴을 한 번 생성한다. [traceBasin](../../../../examples/passage/landscape.wgsl#L1)은 최대 230단계와 근 찾기 6회, 255m 이후 고정 거리 비율을 쓴다. | T3가 지형 판본마다 높이 최솟값·최댓값을 필터 경계까지 포함해 보관한다. T2가 광선과 겹치지 않는 영역을 증명한 경우만 건너뛴다. 원래 표본의 위상·이전 구간·실루엣을 보존할 수 없으면 원래 탐색을 쓴다. |
| [돌문](../../../../examples/passage/gate.wgsl#L84)은 두께와 반경, [바이크](../../../../examples/passage/bike.wgsl#L144)는 로컬 상자와 기존 최단 거리로 이미 구간을 자른다. | 월드 경계 → 광선별 후보 구간 → 교차 거리·법선·재질·이전 위치로 분리한다. 기존 거리 함수의 보폭, 허용 오차, 근평면 판정과 [수면 반사 광선](../../../../examples/passage/landscape.wgsl#L67)을 유지한다. 수면 반사와 광원용 구간은 카메라 깊이로 잘라내지 않는다. |
| [expose](../../../../examples/passage/landscape.wgsl#L152)는 지형을 먼저 추적하고 돌문·바이크·사람의 거리를 비교한다. 여행자 텍스처에 담긴 값은 이미 색과 광선 거리다. | [공용 혼합 표면 예](../../../../examples/rendering/graphics/scene.ts#L54)처럼 정규화한 광선의 거리 `t`를 `z = t × dot(ray, forward)`로 변환하고 `z ≥ near`인 불투명 적중만 `near / z`로 기록한다. 메시 자세·관절은 이전 판과 짝지어 [frame_motion](../../../../packages/rendering/src/features/frame/modules.ts#L10)에 공급한다. 대응이 없으면 이력을 거부한다. |
| [장면 색 응답과 노출](../../../../examples/passage/landscape.wgsl#L195)을 적용한 뒤 [셔터](../../../../examples/passage/shutter.wgsl#L4)가 이동량과 알파로 표본을 선택한다. | 피사체 고유 물성·바이저·색 응답은 예제에 둔다. T4에서 조명 전 물성을 계산하고, T5는 [공용 깊이와 표면](../../../../packages/rendering/src/features/frame/resources.ts#L9)을 읽어 선형 HDR을 만드는 조명 작업을 배치한다. 기존 셔터의 노출 알파와 공용 모션을 구별하고 톤 변환·셔터를 중복 적용하지 않는다. |

`opaqueHit`은 자기 깊이나 G-buffer를 동시에 읽는 합성을 [거절한다](../../../../packages/rendering/src/features/frame/hit.ts#L26). 따라서 메시 뒤의 탐색을 자르려면 앞 단계의 확정 깊이를 **별도 읽기 자원**에 보존하거나, 교차 결과를 중간 버퍼에 써서 다음 표면 패스가 합치도록 해야 한다. 먼저 그린 불투명 메시까지의 안전한 상한을 알 수 없으면 원래 교차를 수행한다. [현재 폭 제한](../../../../examples/passage/main.ts#L32)과 [2.32 화면비](../../../../examples/passage/main.ts#L340)는 원작 비교에 보존하고, 별도의 16:9 공통 입력에서 양 API의 FHD·4K를 대조한다.

## 02에서 결정할 항목

- 단계 간 깊이 보존을 현행 자원·단계의 읽기 관계로 유도할지, 명시적인 보존 선언으로 노출할지 비교한다. 조기 패스가 실행되지 않는 프레임과 섞인 합성에서 초기화 누락·중복이 모두 0이어야 한다.
- 지형 선행 깊이와 기존 직접 그리기, 하드웨어와 희소·전체 컴퓨트 경로의 전환 조건을 정한다. 4K 장치 한도, 타일 크기, 목록 예산과 경로 전환 진동을 함께 검토한다. 모든 경로에서 화면 오차와 표본 규칙을 고정한다.
- 혼합 표면의 깊이 복사와 중간 적중 버퍼의 비용을 비교한다. D13의 기존 반사·조명과 공용 조명의 차이는 같은 형상·시각에서 먼저 분리한다. D13 외 [기존 도로 표식](../../../../examples/rendering/graphics/scene.ts#L16)에서도 같은 합성으로 표면·모션·동률을 검증한다.

<a id="reproduce"></a>
## 재현

Node.js 24.18.0에서 기존 `main` [형상](../../../../packages/rendering/tests/geometry.test.ts#L349)·[표면 계약](../../../../packages/rendering/tests/frame-contract.test.ts#L85)·[혼합 지형](../../../../packages/rendering/tests/graphics-final-frame-ground.test.ts#L115) 시험 24건과 갤러리의 계층·래스터 시험 6건이 통과했다. 아래는 소스·계획·기록 장치 시험이다. 브라우저와 실기 GPU를 실행하지 않았다.

```sh
node --import tsx --test --test-concurrency=1 packages/rendering/tests/{frame-contract,graphics-final-frame-ground,geometry}.test.ts
(cd .worktrees/graphics-v1-demos && EVERLIGHT_RASTER_GPU=0 EVERLIGHT_HIERARCHY_GPU=0 node --import tsx --test --test-concurrency=1 packages/rendering/tests/{gpu-hierarchy,virtual-raster}.test.ts)
```

추가로 `main` 루트에서 아래 명령으로 64개 조합을 기록했다. 기존 [시험 조각 셰이더](../../../../packages/rendering/tests/frame-contract.test.ts#L36)를 그대로 읽는다. 출력 열은 너비, 컴퓨트, 가림, 깊이 선행, 지형, 해석적 표면, 초기화 패스 목록이다. 현행 결과는 12행이며 깊이 보존이 해결되면 출력은 0행이어야 한다.

```sh
node --import tsx --input-type=module <<'NODE'
import { render } from './packages/rendering/src/index.ts'
import { boxMesh, createRenderer, lookAt, sceneData, sceneHost } from './packages/rendering/src/host/index.ts'
import { createRecordingDevice } from './packages/rendering/src/backend.ts'
import * as f from './packages/rendering/src/features/index.ts'
import { readFileSync } from 'node:fs'
const code = readFileSync('packages/rendering/tests/frame-contract.test.ts','utf8').split('`')[1]
const hit = f.opaqueHit({id:'shape',passId:'shape.hit',description:'Test shell',
  program:{uses:['frame.position','gbuffer.codec','frame.motion'],code}})
const bed = f.createRaster({ columns: 9, rows: 9, spacing: 1, origin: [-4,-4] })
const camera = {position:[0,2,4], rotation:lookAt([0,2,4],[0,0,0]), near:0.04, fov:1}
const world = {id:'w', revision:1, environment:{}, textures:[], lights:[], meshes:[boxMesh('cube')],
  surfaces:[{id:'rock',program:'standard'}], instances:[{id:'i',mesh:'cube',surface:'rock',position:[0,0,0]}]}
for (const size of [[1920,1080],[3840,2160]])
for (const compute of [true,false])
for (const occlusion of [true,false])
for (const prepass of [true,false])
for (const ground of [true,false])
for (const analytic of [true,false]) {
  const device = createRecordingDevice({compute})
  const renderer = createRenderer({device, modules:[sceneHost(),f.fieldHost({rasters:{'terrain.heights':bed}}),f.terrainHost({material:'soil'})]})
  const document = render.define('test',sceneData({textureSize:4}),f.frame(),f.environmentSlots(),f.surfaces(),
    f.geometry({occlusion,prepass}),f.standardMaterial('standard'),
    ...(ground ? [f.terrain({filter:'linear',size:[9,9],quads:8,refinement:3}),f.terrainMaterial(f.standardMaterial('soil'))] : []),
    ...(analytic ? [hit] : []), f.lightingSlots(),f.surfaceShading(),f.deferredLighting(),f.bilinearResolve(),f.simpleToneMap(),f.present())
  const plan = f.checkFrame(document, device.capabilities)
  if (!plan.ok) throw Error(JSON.stringify(plan.error))
  const view = await renderer.view({id:'v',document,size,camera,world})
  view.render({time:0,delta:0,cut:true})
  const draws = device.commands.filter(c=>c.kind==='raster' && c.depth?.write)
  if (new Set(draws.map(c=>c.depth.texture)).size !== 1 || String(view.inspect().renderSize)!==String(size)) throw Error('target')
  const clears = draws.filter(c=>c.depth.load==='clear')
  if (clears.length!==1) console.log(size[0],+compute,+occlusion,+prepass,+ground,+analytic,...clears.map(c=>c.label))
  view.dispose()
  renderer.dispose()
}
NODE
```
