# TA-16 · 강, 계곡, 물

[피처 목록](README.md) / Water & Hydrology

산에서 내려온 물이 골짜기와 강바닥을 따라 흐르고 얕은 물과 젖은 바위의 경계가 일치해야 한다.

## 현재 구현과 경계

[고도 기반 배수망](../../../packages/engine/src/drainage.ts)과 [절차적 수로](../../../packages/engine/src/terrain.ts), [수면 격자](../../../src/three/water-grid.ts), [물 셰이더](../../../src/three/shading.ts)는 서로 역할이 다르다. 현재 수면은 단일 높이의 평면이며 수면의 이동 효과는 수리 시뮬레이션이 아니다.

## 입력과 출력

지형에 따른 하류 인덱스와 누적 집수 면적, 강바닥과 수위에서 유역, 수심과 경계 마스크를 얻는다. 장기 침식과 한 프레임의 파동은 시간 단위와 해상도를 분리한다.

## 기술 키워드

### 수계 생성

무출구 분지, 물길 합류, 하안 침식과 퇴적을 구분한다. 평지의 인공적인 흐름을 피한다.

`Hydrological Modeling` · `River Network Generation` · `Watershed Simulation` · `River Carving` · `River Meandering` · `Flow Accumulation` · `Riverbed Generation` · `Sediment Transport` · `Bank Erosion` · `Floodplain Generation` · `Shallow Water Simulation` · `Flow Map Generation`

### 광학과 수심

시선 입사각에 따른 반사와 수중 흡수, 굴절, 부유 물질 산란을 나누어 비교한다.

`Physically Based Water` · `Fresnel Reflection` · `Refraction` · `Screen Space Reflection (SSR)` · `Planar Reflection` · `Water Absorption` · `Water Scattering` · `Beer–Lambert Law` · `Depth-based Water Color` · `Underwater Caustics`

### 흐름과 접경

완만한 수면과 장애물의 포말, 튀는 물과 젖음의 지속 시간을 구분한다.

`Flow Map Animation` · `Normal Map Advection` · `Gerstner Waves` · `FFT Water Simulation` · `Surface Ripples` · `Foam Generation` · `Shoreline Blending` · `Intersection Foam` · `Whitewater` · `Waterfall Mist` · `Wetness Propagation` · `Wet Rock Shading`

## 수용 기준

1. 합성 분지의 하류는 항상 낮은 이웃을 가리키며 종착점에 모인 셀 수의 총합이 보존되어야 한다.
2. `npm --prefix examples/studio run bench:shore`에서 해안 경계와 반사 비용을 확인한다. Krossá의 얕은 모래톱과 Stokksnes 석호에서 수면 위아래의 전이를 비교한다.

관련 피처 · [TA-04 지형 분석과 환경 데이터](04-analysis.ko.md) · [TA-07 지형 재질 혼합](07-blending.ko.md) · [TA-12 대기와 공간의 깊이](12-atmosphere.ko.md) · [TA-18 날씨와 환경 효과](18-weather.ko.md)
