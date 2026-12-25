# TA-07 · 지형 재질 혼합

[피처 목록](README.md) / Terrain Material Blending

바위가 지면에 묻힌 부분과 주변의 흙·자갈·이끼가 같은 환경의 일부로 보이게 한다.

## 현재 구현과 경계

[툰드라](../../../src/three/tundra.ts)는 지면과 바위에 공통 색과 투영을 사용하며 [접촉 표현](../../../src/three/contact.ts)을 결합한다. 오목도와 유로가 계곡의 젖음·암석색과 [사막](../../../src/three/desert.ts)의 퇴적에 공통으로 쓰인다. 마른 하상은 높이와 경사로 제한한다. 거리장과 가상 텍스처는 후보 기법이다.

[고산 지표](../../../src/three/turf-material.ts)는 풀, 젖은 자갈, 노출 암반과 눈의 경계를 경사와 습도, 상대 높이로 정한다. [생육 조건](../../../packages/engine/src/sward.ts)에서 시작해 긴 풀과 낮은 이끼가 공유할 값을 구분한다. [초지 실험과 측정값](alpine-guide.ko.md)에서 범위와 한계를 확인한다.

## 입력과 출력

고도·경사·곡률·수분과 각 층의 높이 맵을 받는다. 혼합 가중치의 합을 정규화하고 비어 있는 영역에 기본 암반을 지정한다. 경계에서는 색, 표면 기울기와 거칠기를 함께 전환한다.

## 기술 키워드

### 지형 레이어

먼저 지질과 유역으로 큰 구역을 나눈다. 작은 돌이 흙을 뚫고 나오는 경계에는 상대 높이를 쓴다.

`Terrain Splatting` · `Procedural Shader Splatting` · `Height-based Blending` · `Slope-based Blending` · `Curvature-based Blending` · `Layer Weight Normalization` · `Material ID Map` · `Splat Map` · `Biome Blending` · `Geological Layer Blending` · `Erosion-driven Material Distribution`

### 지형과 오브젝트의 결합

월드 좌표로 같은 표면을 조회하고 접점 주변의 높이와 법선을 비교한다. 깊이 기반 처리는 시점 변화와 반사 패스에서도 검증한다.

`Terrain-to-Mesh Blending` · `Mesh-to-Terrain Normal Blending` · `Distance Field Blending` · `Signed Distance Field Intersection` · `Depth Fade` · `Intersection Blending` · `Runtime Virtual Texture (RVT)` · `Terrain Surface Cache` · `World-space Material Sampling` · `Contact Blending` · `Mesh Decals` · `Deferred Decals`

## 비교 자료

[초기 Frostbite의 지형 재질 혼합](https://media.contentapi.ea.com/content/dam/eacom/frostbite/files/chapter5-andersson-terrain-rendering-in-frostbite.pdf)과 [비파괴 레이어 합성 도구](https://gdcvault.com/play/1029086/)에서 런타임 혼합과 제작 도구의 책임을 구분해 읽는다.

## 수용 기준

1. 평면·수직 벽·두 층의 높이가 같은 경우에도 가중치 합이 1이고 NaN이 없어야 한다.
2. Krossá 강둑에서 바위를 한 바퀴 돌며 접점의 밝은 테두리, 과한 암선, 색 또는 법선 이음새를 기록한다.

관련 피처 · [TA-04 지형 분석과 환경 데이터](04-analysis.ko.md) · [TA-06 물리 기반 재질](06-materials.ko.md) · [TA-08 텍스처 반복 제거](08-anti-tiling.ko.md) · [TA-15 그림자와 접지감](15-shadows.ko.md)
