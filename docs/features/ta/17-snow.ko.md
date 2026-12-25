# TA-17 · 설산과 빙하

[피처 목록](README.md) / Snow & Ice

같은 고도에서도 오목한 골과 드러난 능선에 남는 눈의 양이 다르게 보이게 한다.

## 현재 구현과 경계

[차폐 격자](../../../packages/engine/src/shelter.ts)와 [재질](../../../src/three/tundra.ts)은 노출·사면 방향·경사에 따른 잔설을 근사한다. 이 값에는 실제 적설량이나 눈의 압밀 이력이 없다.

## 입력과 출력

표고, 사면향, 그늘, 바람, 장기 온도와 설선에서 잔설 마스크를 구한다. 기하에 쓰는 적설 두께(m)는 무차원 피복률과 따로 관리한다. 젖은 눈과 얼음은 다른 표면 특성을 갖는다.

## 기술 키워드

### 적설과 변형

풍상·풍하의 이동과 급사면 유실을 나눠 본다. 발자국과 다짐을 도입하면 원래의 적설 두께와 바뀐 이력을 분리한다.

`Snow Accumulation` · `Snow Deposition` · `Wind-driven Snow` · `Snow Drift` · `Snow Line` · `Slope-dependent Snow Coverage` · `Snow Avalanche Simulation` · `Snow Compaction` · `Snow Deformation` · `Snow Footprints`

### 눈과 얼음의 광학·지형

햇빛의 반짝임과 그늘의 산란광을 분리한다. 빙하와 갈라진 틈, 녹은 물의 경로는 별도 크기로 다룬다.

`Snow Sparkle` · `Snow BRDF` · `Subsurface Scattering` · `Multiple Scattering in Snow` · `Ice Transmission` · `Ice Absorption` · `Glacier Formation` · `Crevasse Generation` · `Meltwater Simulation` · `Snow-to-Rock Blending`

## 수용 기준

1. [차폐 테스트](../../../examples/studio/tests/shelter.test.ts)에서 평면의 가장자리 응답, 골과 정상의 부호를 확인한다.
2. `shelter` 북마크에서 설선을 고정하고 `snowDrift`만 바꾼다. 태양을 돌려도 피복 위치가 빛을 따라 이동하지 않아야 한다.

관련 피처 · [TA-03 산맥과 암석 형성](03-mountains.ko.md) · [TA-04 지형 분석과 환경 데이터](04-analysis.ko.md) · [TA-06 물리 기반 재질](06-materials.ko.md) · [TA-16 강, 계곡, 물](16-water.ko.md)
