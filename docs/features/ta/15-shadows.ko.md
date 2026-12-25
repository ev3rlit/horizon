# TA-15 · 그림자와 접지감

[피처 목록](README.md) / Shadows & Occlusion

거대한 능선이 만드는 넓은 그림자부터 자갈 밑의 작은 접촉 그림자까지 크기별로 차폐를 다룬다.

## 현재 구현과 경계

[렌더러](../../../src/three/renderer.ts)가 그림자 자원을 관리한다. [바위 접촉 맵](../../../src/three/contact.ts)과 [국소 차폐](../../../src/three/occlusion.ts)는 근거리의 접지감을 보강한다. 같은 화면 갱신 주기에도 별도 렌더 제출마다 필요한 그림자를 갱신한다. 산악 첫 너덜에는 폭 48 m의 근접 차폐를 더한다. 모든 거리에서 같은 해상도의 그림자를 제공하지는 않는다.

고산 이끼의 [교차점 추적](../../../src/three/turf-material.ts)은 광원 쪽 높이 두 점으로 미세한 가림을 근사한다. 접지 그림자와 잎의 기여를 [같은 카메라](../../../examples/studio/tests/alpine-cases.mjs)에서 분리해 확인할 수 있다. [초지 실험과 측정값](alpine-guide.ko.md)에서 범위와 한계를 확인한다.

## 입력과 출력

태양 방향, 차폐 기하, 투영 범위와 표면 법선을 받는다. 직접광 가시도와 주변광 차폐를 분리해 같은 가림을 두 번 곱하지 않도록 한다. 공간 캐시는 원점 이동과 지형 수정 시 유효성을 확인한다.

## 기술 키워드

### 광원 그림자

태양 각지름, 바이어스, 필터 폭과 거리 구간의 경계를 조절한다. 낮은 태양에서 긴 그림자를 포함한다.

`Cascaded Shadow Maps (CSM)` · `Stable Cascaded Shadow Maps` · `Virtual Shadow Maps` · `Percentage Closer Filtering (PCF)` · `Percentage Closer Soft Shadows (PCSS)` · `Contact Hardening Shadows` · `Screen Space Contact Shadows` · `Ray-traced Shadows` · `Distance Field Shadows`

### 지형과 원경

높이장으로 가릴 수 없는 돌출부를 분리한다. 산그늘과 구름 그림자의 갱신 속도를 구분한다.

`Terrain Self-shadowing` · `Heightfield Shadowing` · `Horizon-based Shadowing` · `Cloud Shadows` · `Far-field Shadows` · `Shadow Cache` · `Shadow Clipmaps`

### 주변광과 미세 차폐

오목한 접점과 작은 틈의 밝기를 살피고 화면 바깥으로 이동한 물체의 가림이 사라지는지 확인한다.

`Ambient Occlusion (AO)` · `SSAO` · `HBAO` · `GTAO` · `Multi-bounce AO` · `Ground Truth Ambient Occlusion` · `Specular Occlusion` · `Micro Shadowing` · `Cavity Shadowing`

## 수용 기준

1. 같은 시점에서 `render.passes.shadows`와 `contactShadows`를 독립적으로 켜고 끈다. 접촉부와 먼 능선의 차이를 따로 기록한다.
2. 정지한 바위 옆으로 카메라만 이동해 그림자 떨림, 표면 줄무늬와 그림자가 떨어져 보이는 현상을 검사한다.

관련 피처 · [TA-07 지형 재질 혼합](07-blending.ko.md) · [TA-13 하늘과 입체 구름](13-clouds.ko.md) · [TA-14 자연광과 간접광](14-lighting.ko.md) · [TA-22 움직이는 화면의 안정성](22-temporal.ko.md)
