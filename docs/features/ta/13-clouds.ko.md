# TA-13 · 하늘과 입체 구름

[피처 목록](README.md) / Sky & Volumetric Clouds

하늘을 올려다볼 때와 구름 아래 산비탈을 바라볼 때 구름의 위치와 빛 변화가 연결되어야 한다.

## 현재 구현과 경계

[기상 코드](../../../src/three/weather.ts)는 공간 밀도와 시선 적분으로 구름을 만든다. [고도 실험](../../guides/studies/rendering/altitude.ko.md)은 구름 안의 적분 표본 간격을 다룬다. 하늘은 40회 기준에서 긴 광선의 표본 수를 최대 72회까지 늘린다. [180회 적분과의 오차](../../measurements/ta/landscape/sky.json)는 공간 잔차와 인접 프레임의 잔차 변화를 따로 기록했다. 시간 누적과 체커보드 방식은 비교 대상이다.

## 입력과 출력

태양 방위·고도, 구름 기저 높이, 운량과 시간별 이동을 받는다. 같은 밀도장을 하늘 적분과 지형에 닿는 태양광에 사용한다. 구름층 밖과 안에서 광선의 유효 구간을 각각 계산한다.

## 기술 키워드

### 하늘과 밀도

태양 원반, 하늘빛과 구름의 높이별 단면을 정한다. 큰 덩어리를 먼저 만들고 가장자리에만 미세한 침식을 적용한다.

`Physical Sky Model` · `Sky Atmosphere` · `Solar Position` · `Sun Disk` · `Sky Irradiance` · `Volumetric Cloud Rendering` · `Ray Marching` · `Perlin–Worley Noise` · `Worley Noise` · `Cloud Density Field` · `Weather Map` · `Cloud Coverage` · `Cloud Erosion` · `Cloud Type Profile` · `Cloud Height Gradient` · `Cloud Advection`

### 빛과 그림자

역광 테두리와 두꺼운 부분의 투과율, 구름 밑의 밝기와 지표면 이동을 함께 확인한다.

`Cloud Multiple Scattering` · `Beer–Lambert Law` · `Beer–Powder Approximation` · `Silver Lining` · `Cloud Shadow Map` · `Cloud Ambient Occlusion` · `Crepuscular Rays`

### 표본 예산

빈 공간과 하늘 경계에 다른 표본 수를 배정한다. 재투영을 시험할 때는 구름 이동도 추적한다.

`Temporal Cloud Reprojection` · `Checkerboard Cloud Rendering` · `Empty Space Skipping` · `Adaptive Ray Marching`

## 수용 기준

1. `npm --prefix examples/studio run bench:horizon`에서 산과 구름의 경계 오차를 나란히 본다. 태양 쪽과 반대쪽을 모두 기록한다.
2. `npm --prefix examples/studio run test:sky-views`로 수면 반사 유무의 영향을 검사한다. 구름 아래에서 층 안으로 들어가며 줄무늬와 돌발 노출을 확인한다.

관련 피처 · [TA-12 대기와 공간의 깊이](12-atmosphere.ko.md) · [TA-14 자연광과 간접광](14-lighting.ko.md) · [TA-15 그림자와 접지감](15-shadows.ko.md) · [TA-22 움직이는 화면의 안정성](22-temporal.ko.md)
