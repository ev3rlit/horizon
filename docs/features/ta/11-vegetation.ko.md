# TA-11 · 식생과 생태계

[피처 목록](README.md) / Vegetation & Ecosystem

바람을 맞는 사구와 습한 강둑에서 풀의 종류, 군집 크기와 움직임이 달라야 한다.

## 현재 구현과 경계

[초지](../../../packages/engine/src/meadow.ts)는 수면과의 간격, 경사와 노이즈로 후보를 선별한다. [풀 메시](../../../src/three/foliage.ts)는 사초와 황새풀을 휜 리본으로 만들며 [셰이더](../../../src/three/shading.ts)가 흔들림을 준다. 생장 모델과 계절 변화는 연구 대상이다.

사구가 있는 월드에서는 군락별로 `windwardThinning`을 지정할 수 있다. 바람이 오르막으로 부는 면에서 풀을 줄인다. [TA-04의 노출도](04-analysis.ko.md)와 사구 진행 방위를 사용한다. 실제 설정과 비교 결과는 [Stokksnes 실습](analysis-guide.ko.md)에 있다. [나미브](../../../examples/studio/worlds/06-namib.json)에서는 먼 사구에 가려진 곳의 제거 확률을 최대 80% 낮춘다. 마른 하상의 군락 중심은 작가가 지정한다.

고산 초지에서는 [서식 조건](../../../packages/engine/src/sward.ts)이 피복의 바탕을 만들고 [풀포기](../../../src/three/grass-tiles.ts)는 그 위에 모인다. 긴 잎을 모두 끈 상태에서 둔덕과 끝순을 먼저 확인한다. 잎의 등급은 화면에 투영되는 길이와 거리로 나눈다. [초지 실험과 측정값](alpine-guide.ko.md)에서 범위와 한계를 확인한다.

## 입력과 출력

종별 패치와 수분·토심·경사·노출 마스크를 정적 입력으로, 돌풍과 접촉을 동적 입력으로 나눈다. 뿌리 위치와 개체 ID를 고정하고 끝부분의 변형에 최대 이동량을 둔다.

## 기술 키워드

### 식생 생성

종마다 선호하는 서식 범위와 경쟁 규칙을 정한다. 수변에서 군집이 자연스럽게 끊어지는지 확인한다.

`Procedural Vegetation` · `Biome System` · `Ecological Simulation` · `Vegetation Succession` · `Habitat Suitability` · `Soil Moisture Distribution` · `Grass Density Map` · `Moss Distribution` · `Vegetation Clustering` · `Species Competition` · `Ground Cover` · `Seasonal Variation`

### 식생 렌더링

실제 잎 메시와 원거리 대체물의 면적, 투과광, 바닥색과 실루엣을 비교한다.

`GPU Instanced Grass` · `Procedural Grass Blades` · `Grass Clump` · `Alpha Clipping` · `Alpha-to-Coverage` · `Two-sided Shading` · `Thin Surface Transmission` · `Subsurface Scattering` · `Leaf Translucency` · `Normal Bending` · `Hemisphere Normal` · `Impostor Rendering` · `Octahedral Impostor` · `Vegetation LOD` · `Grass Shell Rendering` · `Ground Color Matching`

### 바람과 움직임

넓은 돌풍은 공유하고 개별 위상만 분산한다. 날리는 풀 끝을 포함해 가시 범위를 확장한다.

`Wind Field` · `Global Wind` · `Local Wind` · `Gust Simulation` · `Turbulence` · `Curl Noise` · `Per-instance Phase Offset` · `Vertex Animation` · `Pivot-based Animation` · `Grass Interaction` · `Vegetation Bending` · `Wind Attenuation` · `Wind Occlusion`

## 수용 기준

1. [배치 테스트](../../../examples/studio/tests/meadow.test.ts)에서 수면 아래 제외와 시드 재현성을 확인한다.
2. [가시성 테스트](../../../examples/studio/tests/vegetation.test.ts)와 실제 역광 이동에서 바람이 강할 때 풀 끝이 사라지거나 패치가 통째로 튀는지 검사한다.
3. 풍상면 밀도 감소를 높여도 남은 포기의 ID·위치·크기는 그대로여야 한다. [Studio에서 저장한 월드](../../../examples/studio/tests/analysis-map.mjs)를 다시 열어 같은 프레임의 영상을 비교한다.

관련 피처 · [TA-04 지형 분석과 환경 데이터](04-analysis.ko.md) · [TA-10 자연물 배치](10-scattering.ko.md) · [TA-18 날씨와 환경 효과](18-weather.ko.md) · [TA-22 움직이는 화면의 안정성](22-temporal.ko.md)
