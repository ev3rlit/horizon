# TA-14 · 자연광과 간접광

[피처 목록](README.md) / Global Illumination

해가 닿는 모래와 그늘진 암벽의 밝기 관계를 보존하고 원거리 능선의 그늘에도 지형이 읽힐 만큼의 간접광을 남긴다.

## 현재 구현과 경계

[공통 조명](../../../src/three/shading.ts)과 [툰드라](../../../src/three/tundra.ts)는 태양과 하늘·수평선 색에 기반한 반사광을 근사한다. 실제 조도 보정, 장거리 GI와 다중 반사는 아직 비교 대상이다.

## 입력과 출력

태양 방향과 밝기, 하늘의 입사광, 재질과 차폐를 입력한다. 직접·간접·정반사 성분을 개별적으로 확인할 수 있게 하고 원경을 단순화할 때의 광량 오차를 따로 측정한다.

## 기술 키워드

### 직접광

조도와 휘도, 광원 각지름과 카메라 노출을 구분한다. 태양광을 꺼도 하늘에서 들어오는 빛이 남는지 확인한다.

`Physically Based Lighting` · `Directional Sun Light` · `Physical Light Units` · `Illuminance (Lux)` · `Luminance (cd/m²)` · `Solar Angular Diameter` · `Sky Light` · `Image-Based Lighting (IBL)` · `HDR Environment Lighting`

### 간접광

바위 아래와 협곡, 모래 표면의 반사색이 주변에 미치는 영향을 비교한다. 정적 데이터와 시간에 따라 갱신되는 값을 분리한다.

`Global Illumination (GI)` · `Diffuse Interreflection` · `Color Bleeding` · `Multi-bounce Lighting` · `Irradiance Probes` · `Spherical Harmonics` · `Light Probe Volume` · `Dynamic Diffuse Global Illumination (DDGI)` · `Radiance Caching` · `Surface Cache` · `Screen Space Global Illumination (SSGI)` · `Voxel Cone Tracing` · `Ray-traced Global Illumination` · `Precomputed Radiance Transfer` · `Far-field Global Illumination` · `Skylight Occlusion` · `Bent Normal Lighting`

## 제작 원자료

[코지마 프로덕션의 GCC 발표 보도](https://gamemakers.jp/article/2026_06_05_137538/)에서 광대한 사암 지형의 원거리 간접광, 실사와 기준 렌더 비교 과정을 참고한다.

## 수용 기준

1. 노출을 고정하고 같은 암벽에서 햇빛과 그늘의 선형 휘도 비율을 거리별로 남긴다.
2. 원거리 간접광의 단순화 전후에 골짜기 명암 손실과 단계별 GPU 시간을 비교한다. 가려진 쪽의 빛샘도 확인한다.

관련 피처 · [TA-06 물리 기반 재질](06-materials.ko.md) · [TA-12 대기와 공간의 깊이](12-atmosphere.ko.md) · [TA-15 그림자와 접지감](15-shadows.ko.md) · [TA-26 렌더링 검증](26-validation.ko.md)
