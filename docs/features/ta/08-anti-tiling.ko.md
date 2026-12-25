# TA-08 · 텍스처 반복 제거

[피처 목록](README.md) / Texture Synthesis & Anti-Tiling

발밑의 모래 입자부터 수백 미터에 걸친 지질 색상 변화까지 서로 다른 크기의 정보가 읽혀야 한다.

## 현재 구현과 경계

[표면 셰이더](../../../src/three/tundra.ts)는 월드 좌표에 여러 크기의 노이즈, 삼면 투영과 평면 투영을 조합한다. [점토](../../../src/three/desert.ts)는 회전과 배율이 다른 두 투영의 기울기를 같은 좌표계로 되돌려 혼합한다. 히스토그램 보존이나 확률적 타일링은 비교할 대안이다.

[고산 초지의 삼각 격자](../../../src/three/turf-patches.ts)는 8.1m와 29m 무늬를 섞을 때 기울기와 미분을 함께 뒤집고 대비를 보정한다. [주기 검사](../../../examples/studio/tests/turf-pattern.mjs)는 두 축의 자기상관과 잔차 RMS를 함께 기록한다. [초지 실험과 측정값](alpine-guide.ko.md)에서 범위와 한계를 확인한다.

## 입력과 출력

반복 가능한 재질 세트와 실제 반복 길이(m), 월드 위치, 법선과 픽셀 미분을 입력한다. 위치 기반 시드를 고정하고 변환된 UV에 맞춰 기울기 방향까지 복원한다. 멀어질수록 미세 변화는 평균으로 수렴시킨다.

## 기술 키워드

### 반복 억제

표본 수와 색 대비 손실을 함께 비교한다. 높이·반사색·법선에 같은 무작위 변환을 사용한다.

`Stochastic Texture Sampling` · `Texture Bombing` · `Hexagonal Tiling` · `Histogram-preserving Blending` · `Texture Synthesis` · `Wang Tiles` · `Randomized UV Rotation` · `Randomized UV Offset`

### 투영과 공간 주파수

절벽에서 투영이 늘어나는지 확인한다. 큰 색 변화와 미세 요철에 서로 다른 반복 길이를 준다.

`World-space UV Mapping` · `Triplanar Mapping` · `Biplanar Mapping` · `Macro Variation` · `Macro Color Map` · `Micro Detail Map` · `Detail Normal Map` · `Distance-based Texture Scaling` · `Multi-frequency Texture Blending`

### 저장과 필터링

사선 시야에서 필요한 밉 단계와 이방성 필터 비용을 측정한다. 디테일 법선의 평균 길이 변화를 확인한다.

`Texture Array` · `Virtual Texturing` · `Anisotropic Filtering` · `Mipmapping` · `Mip Bias` · `Normal Map Filtering` · `Reoriented Normal Mapping (RNM)`

## 수용 기준

1. 상공에서 같은 평면의 반복 전후 공간 자기상관을 비교한다. 격자 주기의 피크와 색 분산을 함께 기록한다.
2. 낮은 시점으로 전환해 미끄러짐과 흐림을 검사한다. 원점 이동 전후 동일 지점의 무늬가 이어져야 한다.

관련 피처 · [TA-06 물리 기반 재질](06-materials.ko.md) · [TA-07 지형 재질 혼합](07-blending.ko.md) · [TA-21 스트리밍과 리소스 관리](21-streaming.ko.md) · [TA-22 움직이는 화면의 안정성](22-temporal.ko.md)
