# TA-12 · 대기와 공간의 깊이

[피처 목록](README.md) / Atmospheric Scattering

여러 겹의 능선 사이에 공기층이 느껴져야 한다. 역광에서는 태양 방향의 산란이 강해지고 계곡의 저층 안개는 위에서 보아도 지형을 따라 남아야 한다.

## 현재 구현과 경계

[기상 셰이더](../../../src/three/weather.ts)와 [안개](../../../src/three/mist.ts)는 시선과 고도에 따른 공기층을 근사한다. `mistCulling`은 광선과 안개층의 교집합이 비어 있거나 원경 근사에 완전히 도달한 경우의 연산을 생략한다. [같은 경로의 시간과 오차](landscape-guide.ko.md)를 기준으로 기본값을 정했다. 아래의 분광 성분과 전체 다중 산란 LUT는 연구 후보다.

## 입력과 출력

눈과 지표 사이 거리, 시선, 태양 방향, 고도별 밀도를 받아 투과율과 유입 산란광을 계산한다. 지면색에 투과율을 곱하고 유입광을 더한다. 하늘·원경·물 반사에서 같은 대기 조건을 쓴다.

## 기술 키워드

### 산란과 소멸

공기 분자·에어로졸·흡수 성분을 분리한다. 광학 깊이에 따라 직접 보이는 빛과 경로에 추가되는 빛을 계산한다.

`Physically Based Atmosphere` · `Aerial Perspective` · `Rayleigh Scattering` · `Mie Scattering` · `Ozone Absorption` · `Single Scattering` · `Multiple Scattering` · `Atmospheric Extinction` · `Atmospheric Transmittance` · `In-scattering` · `Out-scattering` · `Optical Depth` · `Henyey–Greenstein Phase Function` · `Atmospheric Density Profile` · `Aerosol Density` · `Atmospheric Turbidity`

### 안개와 국소 차폐

산 사이 안개와 지면에 붙은 얕은 안개를 구분한다. 구름 그림자가 능선을 가를 때에도 원경 대비를 확인한다.

`Height Fog` · `Exponential Height Fog` · `Volumetric Fog` · `Local Fog Volume` · `Valley Fog` · `Ground Mist` · `Volumetric Shadowing`

### 사전 계산

태양과 관찰 고도에 종속된 값만 갱신한다. 고도 경계와 태양 주변의 보간 오차를 확인한다.

`Atmospheric LUT` · `Transmittance LUT` · `Multiple Scattering LUT` · `Sky View LUT` · `Aerial Perspective Volume`

## 제작 원자료

[Frostbite의 하늘과 대기](https://media.contentapi.ea.com/content/dam/eacom/frostbite/files/s2016_pbs_frostbite_sky_clouds.pdf)와 [Decima의 대기 산란·높이 안개](https://www.guerrilla-games.com/read/decima-engine-advances-in-lighting-and-aa)를 비교한다.

## 수용 기준

1. 같은 물질과 균일한 조명을 가진 표적을 거리별로 두고 밀도가 양수일 때 투과율이 증가하지 않는지 확인한다.
2. [고도 비행](../../guides/studies/rendering/altitude.ko.md)과 수면 반사에서 계곡의 안개, 능선별 대비·색, 순광과 역광 차이, 하늘 경계의 단절을 기록한다.

관련 피처 · [TA-13 하늘과 입체 구름](13-clouds.ko.md) · [TA-14 자연광과 간접광](14-lighting.ko.md) · [TA-18 날씨와 환경 효과](18-weather.ko.md) · [TA-23 시네마틱 카메라와 색채](23-camera.ko.md)
