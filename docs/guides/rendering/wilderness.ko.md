# VAST WILDERNESS · D21에서 배우는 대규모 식생 배치와 최적화

발밑의 잎을 따라 걷다가 숲으로 들어가고, 언덕 위로 날아올랐을 때도 같은 나무와 그늘이 남아야 합니다. 먼저 보존할 월드와 피복을 선언하고, 어떤 인스턴스를 어떤 비용으로 그릴지 결정합니다. [실시간 진입점](../../../examples/rendering/meadow/main.ts)과 기록 검사는 같은 [장면 합성 함수](../../../examples/rendering/meadow/wilderness.ts)를 사용합니다. 아래의 거리와 분기 조건은 이 데모에서 선택한 값입니다. 카메라를 조금 돌렸는데 전송량이 급증하거나 여러 패스가 같은 재질을 읽어야 한다면 [D22의 슬롯 유지와 셰이더 합성](basalt.ko.md)을 이어서 봅니다.

## Large scale instancing · 수백만 후보를 어디에 저장할까
<!-- everlight {"key":"instances","keywords":["large scale instancing","large-scale instancing","GPU instancing","dense vegetation","large world rendering","millions of instances","foliage instancing","instance buffers","D21"],"apiRefs":["@everlight/rendering/features#farSurface.white","@everlight/rendering/host#farSpace.changedWords","@everlight/rendering/host#createRenderer"],"exampleRefs":["vast-wilderness"]} -->

장면을 고정 자료, 시점별 선택, 프레임별 변형으로 나눕니다. 수백만 개의 풀에 매 프레임 변환 행렬을 만들어 보내면 카메라를 돌리는 동작만으로 전송량이 커집니다. 풀과 나무에 필요한 자료의 수명이 다릅니다.

| 종류 | 한 번 준비할 자료 | 카메라·시간이 바뀔 때 |
| --- | --- | --- |
| 풀·이삭 | 월드 격자, 종별 간격, 시드, 지형 | [패치](../../../examples/rendering/meadow/patches.ts)에서 16×16 후보 단위로 선별하고 셀과 인스턴스 번호로 뿌리를 복원합니다. 바람은 정점에서 평가합니다. |
| 나무 | 위치·크기·종 등 원본, [공간 순서](../../../examples/rendering/meadow/horizon.ts) | 32m 타일에 모은 연속 범위를 제출하고 근접 수관만 세분합니다. |
| 하늘·지형 | 지형 조사, 정적 광원과 하늘의 의존 입력 | 시점에 맞는 자료를 재사용하고 바뀐 범위만 갱신합니다. |

[선언 조립](../../../examples/rendering/meadow/wilderness.ts)에서 `survey → patchSet → grassland`로 자료와 장면을 준비하고 `createRenderer`에 호스트 모듈과 원본 해상도 정책을 건넵니다. `cameraAt`은 시점과 바람을 바꿉니다. 이 중 `createRenderer`는 공용입니다. 나머지 함수는 D21의 배치·선별·합성 정책입니다. 새 프로젝트에서는 정책을 자체 선언으로 구성하고 예제 내부 파일을 라이브러리처럼 가져오지 않습니다.

개별 편집·충돌·저장이 필요한 나무는 안정적인 ID로 관리합니다. 독립적인 상태가 없는 지표 피복은 셀에서 복원합니다. 도시로 옮기면 건물의 영속 ID와 창문 패턴의 재생성 규칙을 같은 방식으로 나눌 수 있습니다. 후보 수, 선별한 범위 수, 실제 인스턴스·삼각형 수, 화면 피복은 서로 다른 지표입니다.

## Vegetation placement · 경사와 그늘에 따라 군락 만들기
<!-- everlight {"key":"habitat","keywords":["vegetation placement","procedural scattering","procedural vegetation distribution","ecological distribution","biome","forest density","world space seed","deterministic placement","spatial fields","snow forest"],"apiRefs":["@everlight/rendering/features#farSurface.white"],"exampleRefs":["vast-wilderness"]} -->

[지형 조사](../../../examples/rendering/meadow/land.ts)에서 높이와 경사, 건조도, 수관 그늘을 같은 좌표계에서 읽습니다. 큰 스케일에서 초원과 숲의 경계를 정하고 작은 스케일에서 종과 성장 상태를 섞습니다. 수관 아래의 밀도와 종을 함께 바꾸면 숲에 들어설 때도 지면이 이어집니다. D21의 조사 자료는 시드 15807과 2,048m 주기를 갖습니다. 장거리 비행에서 같은 무늬가 드러나는지도 따로 검사합니다.

배치의 키는 월드 셀, 셀 안의 후보 번호, 고정된 시드입니다. 순회 순서, 프레임, 카메라 원점은 빼 둡니다. `farSurface.white`에 넘기기 전에 음수 좌표까지 `Math.floor`로 정수화합니다. CPU의 정수 변환과 셰이더의 내림 차이를 막고, 양쪽에서 정확히 표현되는 범위로 셀을 제한합니다. 각 축과 종 선택에는 서로 다른 고정 시드를 할당합니다.

아래는 셀마다 후보 하나를 복원하는 작은 CPU 실험입니다. 저장소 루트에서 Node 24로 실행합니다. 카메라가 떠났다가 돌아올 때 후보의 순서가 바뀌어도 셀별 위치는 같습니다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { farSurface } from '@everlight/rendering/features'
function root(x, z) {
  const i = Math.floor(x), j = Math.floor(z)
  return [i + farSurface.white(i, j, 15807), j + farSurface.white(i, j, 15808)]
}
const cells = [[-0.2, 3.1], [1.3, -2.7], [4, 5]]
const before = cells.map(p => root(...p))
const revisit = cells.toReversed().map(p => root(...p)).reverse()
assert.deepEqual(revisit, before)
assert.deepEqual(root(-0.9, 3.8), before[0])
console.log(before)
JS
```

설원으로 옮길 때는 같은 뿌리를 유지하고 사면의 일조량·적설·수관 차폐에서 수종과 하부 식생의 비율을 정합니다. 눈이 쌓인 뒤에 나무가 이동하면 시드나 좌표 변환이 바뀐 것입니다.

## LOD transition · 걸어도 풀이 눕지 않도록 피복 유지하기
<!-- everlight {"key":"lod","keywords":["LOD transition","grass popping","LOD popping","impostor","ground coverage","level of detail","distance representation","grass density","draw distance","grass LOD"],"apiRefs":["@everlight/rendering/features#farSurface.white","@everlight/rendering/features#farSurface.farSurfaceShader"],"exampleRefs":["vast-wilderness"]} -->

[거리 설정](../../../examples/rendering/meadow/planting.ts)에서 `reach`는 개별 풀잎과 이삭의 최대 표현 거리에만 곱합니다. 풀잎 격자는 0.025m 간격이며, ×1·×2·×4·×8에서 그대로입니다. ×2는 풀잎 15.72m와 이삭 25.30m, ×8은 62.88m와 101.20m입니다. 다른 군집 띠는 10~42m, 30~112m, 66~416m처럼 겹칩니다. ×8을 전체 식생 수나 원경 밀도 8배로 해석하면 비교가 틀어집니다.

1. [잎 형태](../../../examples/rendering/meadow/ribbons.ts)는 뿌리와 휘어진 끝을 유지합니다. 근접 2.8m 부근에서 50정점과 8정점 표현의 소유 셀을 구분합니다. 먼 잎은 단순한 형태로도 투영 면적을 보존합니다. 전환을 이유로 키를 줄이면 걸을 때 풀이 눕는 것처럼 보입니다.
2. [수관](../../../examples/rendering/meadow/crowns.ts)은 가까운 가지와 먼 임포스터의 피복을 상보적으로 연결합니다. 항공 시점에서는 윗면과 빈틈도 비교합니다.
3. 같은 셀 경계를 앞뒤로 통과하고, 누락되거나 중복된 뿌리와 밝기·피복의 급변을 확인합니다. 새 화각·해상도·수종에서는 투영 폭과 실루엣을 기준으로 전환 거리를 다시 정합니다.

## GPU culling · 화면 밖 그림자와 가림 검사 비용
<!-- everlight {"key":"visibility","keywords":["GPU culling","frustum culling","occlusion culling","shadow casters","Hi-Z","indirect draw","visibility","overdraw"],"apiRefs":["@everlight/rendering/host#createRenderer","@everlight/rendering/features#farSurface.farSurfaceShader"],"exampleRefs":["vast-wilderness"]} -->

시야 밖의 나무가 보이는 풀 위에 그림자를 드리울 수 있습니다. [수광 영역](../../../examples/rendering/meadow/receivers.ts)을 기준으로 광원에 필요한 집합을 따로 구합니다. 바람과 굽힘을 포함한 경계가 확실히 벗어날 때만 제거합니다. 시야를 벗어난 순간 그림자가 끊기면 두 집합부터 대조합니다.

[원거리 풀 선별](../../../examples/rendering/meadow/gaps.ts)은 WebGPU에서 해당 후보가 150만 이상이고 눈높이가 3.25m 이하일 때 적용합니다. 현재 프레임의 역방향 깊이를 8×8픽셀 단위로 요약합니다. 모든 픽셀이 앞에서 가렸다고 확신할 때만 버립니다. 빈 픽셀과 근평면에 걸친 후보는 남깁니다. 목록 용량 2²¹개를 넘기면 같은 프레임에 직접 제출합니다. 결과를 CPU로 읽을 때까지 기다리지 않습니다.

같은 후보와 카메라로 직접 경로와 선별 경로를 대조합니다. 깊이 요약, 목록 작성, 간접 명령과 실제 그리기 시간을 합쳐 비교하고 [명령 집계](../../../examples/rendering/meadow/commands.ts)와 피복을 확인합니다. 단순 GPU 선별 비율로 속도 향상을 판단하면 숲길처럼 겹침과 그림자가 많은 장면을 놓칩니다.

## Incremental upload · 카메라를 돌릴 때 바뀐 범위만 전송하기
<!-- everlight {"key":"residency","keywords":["incremental upload","partial buffer upload","dirty ranges","cache invalidation","buffer residency","camera rotation","sky cache","changedWords"],"apiRefs":["@everlight/rendering/host#farSpace.changedWords","@everlight/rendering/host#createRenderer"],"exampleRefs":["vast-wilderness"]} -->

[패치 제출](../../../examples/rendering/meadow/patches.ts)은 뷰와 버퍼별로 이전 제출의 불변 스냅샷과 자원 세대를 저장합니다. 최초 생성·세대 교체·길이 변경은 유효 데이터를 전부 올립니다. 같은 객체를 제자리에서 수정하면 비교할 원본이 사라집니다. 같은 세대에 같은 불변 객체가 오면 비교 자체를 건너뜁니다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { farSpace } from '@everlight/rendering/host'
const before = new Float32Array(12)
const next = before.slice()
next[5] = 1
const ranges = farSpace.changedWords(before, next, 0, 4)
assert.deepEqual(ranges, [{ start: 4, end: 8 }])
assert.deepEqual(farSpace.changedWords(next, next.slice()), [])
console.log(ranges.map(({start, end}) => [4 * start, next.subarray(start, end).byteLength]))
JS
```

결과 `[[16, 16]]`은 시작 16바이트, 길이 16바이트입니다. 끝은 제외하고 구간과 정렬, 병합 간격은 32비트 워드 단위입니다. 즉시 쓰기는 `ctx.writeBuffer(id, 4 * start, next.subarray(start, end))`로 요청하고 성공한 제출 뒤 `ctx.afterSubmit`에서만 비교 기준을 교체합니다. 이 시점에도 GPU는 실행 중일 수 있습니다. 여러 프레임에 걸쳐 처리되거나 세대 변경으로 폐기될 수 있는 지연 쓰기는 완료된 범위를 따로 관리합니다.

다른 배열을 비교할 때는 전체 워드를 읽습니다. 흩어진 변경을 묶으면 호출 수가 줄고 전송량은 늘어납니다. D21의 병합 간격 256, 정렬 4를 출발점으로 비교 시간, 쓰기 횟수, 바이트와 전체 전송 비용을 측정합니다.

[하늘 캐시](../../../examples/rendering/meadow/optics.ts)의 키는 고정 투영·해상도·대기 조건에서 방향입니다. 평행 이동 중에는 유지하고 회전 중에는 보이는 하늘을 계산하며 회전이 멈출 때 한 번 갱신합니다. 카메라 위치가 바뀌면 장면 이력은 재투영해야 합니다. 동적인 구름을 도입하면 시간과 날씨도 키에 추가합니다.

## Photorealistic vegetation · 풀잎의 결, 나뭇잎과 투과광
<!-- everlight {"key":"appearance","keywords":["photorealistic vegetation","leaf detail","grass texture","foliage shading","subsurface transmission","wind field","alpha coverage","vegetation lighting"],"apiRefs":["@everlight/rendering/features#farSurface.farSurfaceShader","@everlight/rendering/features#farSurface.white"],"exampleRefs":["vast-wilderness"]} -->

지면의 색과 잎의 형태를 구분해서 검사합니다. [조직과 잎맥](../../../examples/rendering/meadow/tissue.ts), [근접 가지와 잎](../../../examples/rendering/meadow/shoots.ts), [태양광](../../../examples/rendering/meadow/sun.ts)을 각각 열어 봅니다. 텍스처의 출처와 재사용 조건은 [자산 기록](../../../examples/rendering/meadow/NOTICE.txt)에서 확인합니다.

- 지면 가까이에서 잎맥 방향, 양면의 명암, 뿌리에서 끝까지의 곡률과 줄기 그림자를 봅니다. 잎맥이 멀리서 깜박이면 축소 필터와 알파 피복부터 검사합니다.
- 군집 전체의 돌풍을 공유하고 줄기 강성·길이와 월드 위치로 잔진동을 다르게 줍니다. 색과 그림자 패스에서 같은 뿌리와 변형을 씁니다.
- `farSurface.farSurfaceShader('wgsl')` 또는 `'glsl'`은 표본과 피복 등을 위한 셰이더 함수의 소스를 반환합니다. 진입점과 텍스처 바인딩, 시간, 바람과 식물의 형태는 장면에서 구성합니다. CPU와 `far_white`의 셀과 시드를 맞춥니다.

`view=2`에서 풀잎, `view=9`에서 나뭇잎, `view=8`에서 숲 경계를 확인합니다. `L`로 태양광만 바꿔 보고, 뿌리 위치와 카메라가 고정된 상태에서 역광과 그늘이 함께 달라지는지 봅니다.

## Tree shimmer · 원경 윤곽 떨림과 바람 구분하기
<!-- everlight {"key":"stability","keywords":["tree shimmer","foliage flicker","temporal stability","shimmering","jitter","ghosting","wind","grass flicker","silhouette"],"apiRefs":["@everlight/rendering/features#farSurface.farSurfaceShader","@everlight/rendering/host#createRenderer"],"exampleRefs":["vast-wilderness"]} -->

하늘은 고요한데 나무 윤곽이 흔들린다면 `wind=0`으로 두고 재생 상태에서 카메라를 고정합니다. `Space`로 정지한 화면만 보면 제출 중단이 결함을 가릴 수 있습니다. `G`로 바람을 바꾸고 정지·평행 이동·회전·순간 이동을 각각 비교합니다.

| 증상 | 먼저 확인할 것 |
| --- | --- |
| 무풍·고정인데 수관이 반짝임 | 재생과 일시정지의 투영 지터, 수관과 가지가 교대하는 표본 좌표, 피복 임계값 |
| 걸을 때 지표가 내려앉음 | 셀 소유권과 뿌리 ID, 단순화 전후의 투영 높이와 면적 |
| 회전할 때 잔상이 남음 | 이전 뷰로 재투영한 깊이·색의 불일치, 시점 전환의 이력 무효화 |
| 바람을 켜야만 윤곽이 끊김 | 흔들림까지 포함하는 경계, 색과 그림자 변형의 일치 |

D21은 [뷰 갱신](../../../examples/rendering/meadow/main.ts)에서 투영 지터를 끄고, [합성](../../../examples/rendering/meadow/air.ts)에서 고정 시점과 움직이는 시점의 이력 읽기를 구분합니다. 새 장면에서는 하늘·수관 경계·풀을 분리해 연속 프레임의 밝기 차이 p95와 최댓값을 봅니다. 공간 대비와 피복도 함께 비교해 흐리게 만든 결과를 걸러냅니다. [기존 검산 자료](../../features/graphics/v3/wilderness-persistent.ko.md)를 참고합니다.

## GPU profiling · 원본 FHD와 4K에서 같은 장면 비교하기
<!-- everlight {"key":"measurement","keywords":["GPU profiling","frame time","performance budget","WebGPU vs WebGL2","4K native resolution","benchmark","FHD","VAST WILDERNESS"],"apiRefs":["@everlight/rendering/host#createRenderer","@everlight/rendering/host#farSpace.changedWords"],"exampleRefs":["vast-wilderness"]} -->

저장소 루트에서 `npm run demo:graphics`를 실행하고 [D21 초원](http://127.0.0.1:5198/rendering/meadow/?api=webgpu&h=1080&view=1&reach=2&wind=1&sun=1&profile=1)을 엽니다. `h=1080`과 `2160`은 각각 1920×1080과 3840×2160입니다. `api=webgpu`와 `webgl2`를 구분하고 실제 그리기 버퍼 크기를 확인합니다. [카메라](../../../examples/rendering/meadow/camera.ts)와 시드, 바람, 광원과 경로를 고정합니다.

| CLI 변형 | view / reach | 비교 목적 |
| --- | --- | --- |
| `base`, `default`, `extreme` | 1 / 1, 1 / 2, 1 / 8 | 같은 초원에서 개별 풀잎과 이삭의 표현 거리만 변경 |
| `forest`, `flight` | 3 / 2, 6 / 2 | 숲길의 겹침과 고속 이동 중 선별·전송 |
| `ground`, `leaves` | 2 / 2, 9 / 2 | 잎 표면과 근접 피복 |
| `hills`, `aerial` | 4 / 2, 5 / 2 | 지평선, 상공 수관 |
| `wildflowers`, `edge` | 7 / 2, 8 / 2 | 종의 혼합과 숲의 경계 |

```sh
node --import tsx packages/cli/src/main.ts describe example vast-wilderness@default,vast-wilderness@extreme --json --read-only | node skills/everlight/scripts/brief.mjs --api '@everlight/rendering/host#farSpace.changedWords'
```

`calls`는 소스의 호출 경로입니다. [기록 검사](../../../examples/rendering/meadow/checks.ts)는 WGSL에서 11개 변형, GLSL에서 숲길과 ×8을 확인합니다. `preload=false`로 정적 텍스처·정점 전송은 생략합니다. `observed.facts`에서 `input`을 대조하고 `frame-0`과 `frame-1`의 `cellBytes`를 봅니다. `Cells`로 끝나는 버퍼의 쓰기만 세므로 고정 시점에서 두 번째 값이 0이어도 전체 GPU 전송이 사라졌다고 볼 수 없습니다.

`checks`에서 검사한 변형과 범위, 제출 기록을 확인합니다. `unverified`이면 [검사와 색인 생성](../../../packages/cli/guides/commands.ko.md#가이드에서-예제의-실행-근거까지-따라가기)을 따릅니다. 기록 장치만으로 화질이나 FPS를 판정할 수 없습니다.

실기에서는 워밍업 뒤 같은 구간을 반복하고 프레임 간격 p95와 긴 프레임 수, CPU 선별·전송, GPU 패스 시간과 제출량을 나란히 봅니다. GPU 시간이 없으면 결측으로 표시합니다. [04B 당시 측정](../../features/graphics/v3/wilderness-persistent.ko.md#final-timings)에서 4K ×8 양쪽의 후보는 5,364,722개였습니다. WebGPU가 가림 검사 대상 원거리 잎 삼각형의 16.107%만 그렸어도 세 실행의 평균 FPS 중 최솟값은 WebGPU 43.167, WebGL 2 56.252였습니다. 이후 조명을 바꾼 현재 장면은 같은 조건으로 새로 측정해야 합니다.
