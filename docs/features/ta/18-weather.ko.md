# TA-18 · 날씨와 환경 효과

[피처 목록](README.md) / Weather & Environmental VFX

날씨가 변할 때 먼 구름, 가까운 모래바람과 풀의 반응이 하나의 시간축에서 이어지게 한다.

## 현재 구현과 경계

[시간 평가기](../../../packages/engine/src/time.ts)와 [날씨 셰이더](../../../src/three/weather.ts)가 시간·풍속·안개·구름을 사용한다. 내륙 사막은 사구 진행 방향을 바람의 축으로 삼는다. 현재 풍속은 구름과 풀, 표면의 비산광을 움직이며 정점 차폐값은 바뀌지 않는다. 모래폭풍과 강수 입자는 후속 연구 영역이다.

## 입력과 출력

환경 시각, 장기 풍향과 순간 풍속, 지표별 먼지·수분 공급량을 받는다. 지표면 상태와 공기 중 입자, 가시거리와 국소 안개를 구분해 전달한다. 되감기 시 상태를 재현할 수 있도록 초기 조건을 기록한다.

## 기술 키워드

### 사막

지표를 따라 도약하는 모래, 떠 있는 먼지와 열에 의한 굴절을 구분한다.

`Sandstorm` · `Blowing Sand` · `Dust Devil` · `Ground Dust` · `Suspended Dust` · `Particle Advection` · `Heat Haze` · `Heat Distortion` · `Atmospheric Refraction` · `Mirage Simulation` · `Volumetric Dust`

### 산악 환경

능선에서 형성되는 구름, 골의 안개, 비·눈·물보라가 지면에 닿는 조건을 정한다.

`Orographic Clouds` · `Mountain Mist` · `Valley Fog` · `Wind-driven Rain` · `Volumetric Rain` · `Rain Splash` · `Ground Wetness` · `Snow Flurry` · `Waterfall Spray` · `Airborne Particles`

### 공통 시스템

바람장과 날씨 전이를 공간적으로 혼합한다. 입자 수, 화면 점유율과 충돌 정밀도를 각각 조절한다.

`GPU Particle Simulation` · `Vector Field` · `Curl Noise` · `Particle Collision` · `Depth Collision` · `Soft Particles` · `Weather State Machine` · `Weather Transition` · `Spatial Weather Volumes` · `Global Environment Parameters`

## 수용 기준

1. 같은 시각으로 다시 이동했을 때 안개와 구름 위치를 대조한다. 바람을 멈추고 재개할 때 불연속이 없어야 한다.
2. 고도 경계와 새로운 구역 진입 시 밝기 급변, 입자의 지면 관통, 카메라에 붙은 무늬와 오버드로를 확인한다.

관련 피처 · [TA-02 사막과 모래 지형](02-sand.ko.md) · [TA-11 식생과 생태계](11-vegetation.ko.md) · [TA-12 대기와 공간의 깊이](12-atmosphere.ko.md) · [TA-13 하늘과 입체 구름](13-clouds.ko.md) · [TA-17 설산과 빙하](17-snow.ko.md)
