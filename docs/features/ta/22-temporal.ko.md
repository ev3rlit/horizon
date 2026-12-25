# TA-22 · 움직이는 화면의 안정성

[피처 목록](README.md) / Temporal Stability

모래알, 잔디와 먼 능선이 카메라를 움직일 때 반짝이거나 뒤에 잔상을 남기지 않도록 한다.

## 현재 구현과 경계

[재질](../../../src/three/tundra.ts)은 화면 미분으로 미세 주기 무늬를 감쇠한다. [MSAA 관찰](../../measurements/v0.2.0/pilot/observations.ko.md)은 공간 표본을 다룬다. 이 두 방식은 프레임 이력을 이용한 재구성과 적용 범위가 다르다. [연속 프레임 검증](landscape-guide.ko.md)은 구름의 시간 잔차와 같은 갱신 주기 안에서 다른 프레임을 찾았다가 되돌아온 화면을 검사한다.

고산 풀의 세분화가 풀릴 때 추가 정점과 바람 변형을 낮은 단계 삼각형에 수렴시킨다. [경계 검사](../../../examples/studio/tests/alpine-views.mjs)는 여덟 전환 위치 양쪽의 밝기와 RGB 차이, 재방문 시 같은 시간의 화면을 기록한다. [초지 실험과 측정값](alpine-guide.ko.md)에서 범위와 한계를 확인한다.

## 입력과 출력

현재·이전 시점, 개체 변환, 출력 크기와 가림 해제 정보를 받는다. 프레임 이력을 쓰는 경우 컷·되감기·크기 변경·원점 전환에 대한 재설정 또는 좌표 보정 규칙을 둔다.

## 기술 키워드

### 이력 재사용

지면과 바람에 휘는 풀의 이동을 구분한다. 새로 드러난 픽셀은 유효한 이전 표본이 없을 수 있다.

`Temporal Anti-Aliasing (TAA)` · `Temporal Super Resolution` · `Temporal Upsampling` · `Temporal Reprojection` · `Motion Vectors` · `Camera Jitter` · `History Buffer` · `History Rejection` · `Neighborhood Clamping` · `Disocclusion Detection` · `Reactive Mask` · `Ghosting Reduction`

### 작은 표면과 전환

반짝임을 줄일 때 정지 화면의 선명도 손실도 측정한다. 안티앨리어싱과 LOD 전환 효과를 분리한다.

`Temporal Dithering` · `Stochastic Sampling` · `Spatiotemporal Blue Noise` · `Specular Anti-Aliasing` · `Geometric Specular AA` · `Normal Variance Filtering` · `Toksvig Filtering` · `LEAN Mapping` · `LOD Cross-fade` · `LOD Hysteresis` · `Temporal Shadow Stability` · `Subpixel Detail Filtering`

## 수용 기준

1. `npm --prefix examples/studio run bench:msaa`와 [시차 실험](../../guides/world/motion.ko.md)을 기준으로 느린 횡이동·급회전·정지에서 같은 지점의 밝기 변동을 잰다.
2. 모래·풀 끝·능선별로 Shimmering, Flickering, 잔상과 팝인을 확인한다. 독립 프레임 캡처와 순차 재생의 차이를 기록한다.

관련 피처 · [TA-08 텍스처 반복 제거](08-anti-tiling.ko.md) · [TA-11 식생과 생태계](11-vegetation.ko.md) · [TA-15 그림자와 접지감](15-shadows.ko.md) · [TA-19 초대형 월드 렌더링](19-large-world.ko.md) · [TA-26 렌더링 검증](26-validation.ko.md)
