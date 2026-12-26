# 모델링 결과를 렌더러에 넘기는 방법

[01 Ultra 분석](analysis.ko.md) · [제안서 원문](proposal.ko.md) · [재현 코드](rendering.probe.mts) · [편집할 면과 연결 관계](geometry.ko.md)

**장갑판 두 개를 어떻게 그릴까?** 같은 모양이면 로컬 메시 하나를 두 번 배치한다. 한쪽의 면만 편집하면 그쪽에 새 메시를 연결한다. 색이나 위치만 바뀌면 기존 메시를 계속 쓴다. 이 구분을 원문 6.2절과 12.4절에 넣으면 기존 인스턴싱과 LOD를 살리면서 편집 원본도 보존할 수 있다.

## 두 장면 경로의 차이

| 현재 경로 | 재사용할 부분 | 모델링 쪽에서 연결할 부분 |
| --- | --- | --- |
| [장면 선언](../../../packages/engine/src/scene/compile.ts) → [Three.js 어댑터](../../../packages/scene/src/scene.ts) | `geometry(id, model)`에 들어간 모델을 컴파일하고 [`modelGeometry`](../../../packages/scene/src/modeling.ts)로 그릴 버퍼를 만든다. 외부 삼각형 배열과 `flipV`도 지원한다. | 기존 모델의 비교 기준으로 유지한다. `modelGeometry`가 반환하는 버퍼에는 원본 경로가 없으므로 편집기는 [`bakeModel`](../../../packages/engine/src/modeling/mesh.ts)의 `ranges`와 원본 선언을 별도로 보관한다. |
| [렌더링의 RenderWorld](../../../packages/rendering/src/scene/types.ts) → [장면 패킹](../../../packages/rendering/src/scene/pack.ts) | 인덱스가 있는 `Mesh`, 재질 데이터 `Surface`, 배치 `Instance`를 받아 변경된 항목을 업로드하고 재질 프로그램·메시·단계에 따라 묶는다. | 모델링의 [`ModelPlan`](../../../packages/engine/src/modeling/compile.ts)을 이 세 종류로 변환하는 어댑터를 제안한다. 기존 `Mesh`에는 6.2절의 `materialGroups`가 없고 배치 하나가 표면 하나를 참조한다. 서로 다른 재질이 필요한 면은 우선 재질별로 분리하고 같은 부품을 가리키도록 한다. |

두 경로에서 **편집할 면의 ID와 그리기용 인덱스를 분리**한다. 한 면을 삼각형 두 개로 나누거나 UV 경계에서 정점을 복제해도 어느 부품·면에서 왔는지 추적할 수 있어야 한다. `ranges.source`는 도형이 나타난 선언 경로까지 제공한다. 면을 나누고 합친 뒤의 대응, LOD별 대응은 새로 정의해야 한다.

## 실제 연결 실험

저장소 루트에서 Node.js 22.16.0으로 실행했다. [실험](rendering.probe.mts)은 저장소 내부의 삼각형 생성 함수와 행렬 분해 함수, [렌더링 시험 장면](../../../packages/rendering/tests/gpu/geometry.world.ts)을 가져온다. 변환 코드는 실험용이며 공개 API에 추가하지 않았다.

```sh
node --import tsx docs/features/procedural-modeling/rendering.probe.mts
node --import tsx --test packages/rendering/tests/{field,material,geometry,scene-pack,scene-gltf,integration}.test.ts
```

원문 44절의 시작 형상 `box([10, 4, 6])`을 X축으로 −6 m, +6 m 옮겼다. 두 상자 모두 흰색이고 UV가 있다. `compileModel` 결과는 도형 1개와 배치 2개다.

| 검사 | 관찰한 결과 |
| --- | --- |
| 펼친 모델을 변환 | 정점 72개와 원본 구간 2개가 나왔다. 순번 인덱스를 붙여도 선형 RGB를 그대로 주면 [`validateWorldResult`](../../../packages/rendering/src/scene/validate.ts)가 `meshes[0].colors`에서 `render.meshSize`를 반환했다. 알파 1을 추가한 RGBA는 통과했다. |
| 로컬 메시 공유 | 정점 24개·인덱스 36개인 메시 하나를 두 번 배치했다. 중복을 포함한 삼각형 꼭짓점 72개의 월드 위치·법선·UV가 펼친 결과와 모두 일치했다. 둘 다 삼각형 24개를 나타낸다. |
| 변환 반례 | Z축 45° 회전 뒤 X축만 두 배로 늘리면 축이 직교하지 않는다. [`decompose`](../../../packages/rendering/src/scene/math.ts)가 `null`을 반환했다. 위치·회전·배율로만 옮기면 형상이 달라진다. |
| 필드와 재질 연결 | 높이로 만든 마모 계수는 CPU에서 y = −2 m와 2 m일 때 각각 0과 0.5였다. 같은 선언을 `panel.wear` 슬롯으로 공유해 거칠기에 연결했다. 두 메시 경로 각각 GLSL·WGSL [기록 장치](../../../packages/rendering/src/device/recording.ts)에서 `geometry.draw/armor`와 제출 명령을 확인했다. |

기존 시험 6개 파일에서 **74개 통과, 실패·건너뜀 0개**였다. 기록 장치는 셰이더를 실행하지 않는다. 실제 WebGL 2·WebGPU 화면, GPU 표본값, 메모리·속도, 44절의 면 편집은 이 실험에서 검증하지 않았다.

## 제안서에 보강할 계약

1. **배치와 변환(6·12·33장).** [glTF 로더](../../../packages/rendering/src/scene/gltf.ts)는 행렬 분해에 실패하면 선형 변환을 메시에 굽고 위치를 따로 둔다. 이 내부 처리를 공용으로 추출하는 안을 검토한다. 반사는 정점 순서와 법선·접선 방향까지 검사한다. 같은 로더의 `loadGltfResult`와 `notes`는 외부 형상 및 미지원 정보에 쓸 수 있다. GLB 내보내기나 편집 이력 복원은 따로 검증한다.
2. **공간과 속성(9·10·19장).** [엔진 격자를 옮기는 `fieldRaster`](../../../packages/rendering/src/integration/binding.ts)는 미터 단위 XZ 전체 격자, 동일한 축 간격, 선형 보간, 경계 고정, 단일 채널과 일치하는 의미를 요구한다. 3D 위치 기반 값은 [`SpatialField`](../../../packages/rendering/src/features/field/node.ts)와 [CPU 평가](../../../packages/rendering/src/features/field/evaluate.ts)를 검토한다. [`declareField`](../../../packages/rendering/src/features/field/declare.ts)로 공개한 월드 좌표 스칼라는 [재질의 `field.slot`](../../../packages/rendering/src/features/material/field.ts)에서 읽을 수 있다. 우주선과 함께 움직여야 할 긁힘에는 로컬 좌표나 UV를 명시한다. 같은 점을 공유하는 두 면의 서로 다른 역할·곡률은 요소별 입력으로 남긴다.
3. **표면과 베이킹(17~21장).** [`surface.layers`와 `layer`](../../../packages/rendering/src/features/material/surface.ts), [`defineMaterial`](../../../packages/rendering/src/features/material/define.ts)로 도색·노출 금속을 합성하고 완성 재질은 [예제](../../../examples/rendering/materials/weather.scene.ts)에 둔다. [장면 패킹](../../../packages/rendering/src/scene/pack.ts)은 정점색을 채널당 8비트로 줄이므로 역할 ID나 고정밀 속성을 정점색에 보존할 수 없다. `bakeModel`은 삼각형 전개, `bakeField`는 영역을 텍스처에 기록하는 연산이다. 고해상도 형상을 저해상도 UV에 투영하는 작업에는 대응점, UV 이음새, 접선 기준과 실패 판정이 더 필요하다.
4. **부분 편집과 LOD(26·35장).** 변경한 항목을 새 객체로 교체하고 `RenderWorld.revision`을 갱신한다. 표면 교체가 메시 재생성을 일으키는지 [업로드 시험](../../../packages/rendering/tests/scene-pack.test.ts)으로 확인한다. 같은 정점 집합의 단순화는 [`withLevels`](../../../packages/rendering/src/features/geometry/simplify.ts)와 [화면 오차 기반 선택](../../../packages/rendering/src/scene/cull.ts)을 쓴다. 볼트 생성 자체를 생략해 부품 구성이 달라지는 경우는 별도 파생 에셋으로 다룬다.

**02에서 정할 우선순위**는 배치를 공유할 조건, 면과 삼각형 사이의 대응, 좌표·단위와 손실 허용 범위다. 검증 예로 장갑판 둘 중 한쪽만 편집한 뒤 다른 쪽의 원본·메시가 유지되는지, 반사와 전단을 포함한 결과가 기준 형상과 일치하는지 확인한다. 화면 비교는 같은 카메라 경로에서 양쪽 백엔드의 실루엣, UV 방향, 움직일 때 마모 위치와 LOD 전환을 각각 기록한다.
