# TA-27 · 두 환경의 기술 비교

[피처 목록](README.md) / Reference Matrix

어떤 장면으로 기술의 효과를 판단할지 먼저 정한다. 아래의 별은 두 환경을 제작할 때의 연구 우선순위다. 작품의 품질 점수나 엔진 내부 기능 확인표로 사용하지 않는다.

## 관찰 대상

| 레퍼런스 | 관찰할 특징 | Everlight에서 비교할 장면 |
|---|---|---|
| Battlefield 1 — Sinai Desert | 사막의 규모, 모래 재질, 모래바람 | [나미브](../../../examples/studio/worlds/06-namib.json)의 `sea`, `ripples`, `clay`를 [해안 사구](../../../examples/studio/worlds/04-stokksnes.json)와 비교한다. |
| Star Wars Battlefront — Tatooine | 사암, 모래, 지형과 자연물의 일체감 | Stokksnes의 `dawn`과 `strata`에서 접점과 입도를 본다. |
| Death Stranding | 산맥, 화산암, 이끼, 초원, 계곡 | [Krossá](../../../examples/studio/worlds/03-krossa.json)의 강둑과 [Landmannalaugar](../../../examples/studio/worlds/05-landmannalaugar.json)의 잔설을 본다. |
| Death Stranding 2 | 초대형 지형, 지질학적 구조, 광원과 대기 | [장거리 비행](../../guides/world/crossing.ko.md)에서 능선의 층과 원경 명암을 본다. |
| Horizon Forbidden West | 바이옴, 식생, 구름, 대규모 환경 렌더링 | [황새풀 습지와 비구름](../../guides/world/photo-worlds.ko.md)에서 식생과 구름 그림자를 본다. |

검은 해안 사구에는 건조한 내륙 사막과 다른 수분·식생 조건이 있다. 해변에서 측정한 결과를 사막 전체의 검증으로 확대하지 않는다.

## 연구 우선순위

| 기술 영역 | Frostbite 사막 | 데스 스트랜딩 산맥 | 비교할 항목 |
|---|:---:|:---:|---|
| [실제 고도 데이터](01-terrain.ko.md) | ★★★★ | ★★★★★ | 고도 범위, 봉우리 위치 |
| [포토그래메트리](05-acquisition.ko.md) | ★★★★★ | ★★★★★ | 실측 크기와 잔류 그림자 |
| [수력 침식](16-water.ko.md) | ★★★ | ★★★★★ | 유로와 합류부의 단면 |
| [풍력 침식](02-sand.ko.md) | ★★★★★ | ★★★ | 주풍향과 비대칭 퇴적 |
| [지질학적 지층](03-mountains.ko.md) | ★★★★★ | ★★★★★ | 암벽을 가로지르는 층의 연속성 |
| [모래 입자 셰이딩](02-sand.ko.md) | ★★★★★ | ★★ | 반짝임의 면적과 시간 변동 |
| [암석 생성](03-mountains.ko.md) | ★★★★ | ★★★★★ | 주 암반과 파편 형태 |
| [지형 재질 혼합](07-blending.ko.md) | ★★★★★ | ★★★★★ | 표면 접점의 색과 법선 |
| [텍스처 반복 제거](08-anti-tiling.ko.md) | ★★★★★ | ★★★★★ | 반복 주기와 대비 손실 |
| [자연물 배치](10-scattering.ko.md) | ★★★★ | ★★★★★ | 크기별 군집과 접지 |
| [식생](11-vegetation.ko.md) | ★★ | ★★★★★ | 노출·수분별 피복 |
| [대기 산란](12-atmosphere.ko.md) | ★★★★★ | ★★★★★ | 능선별 대비와 색 |
| [볼류메트릭 구름](13-clouds.ko.md) | ★★★★ | ★★★★★ | 두께와 명암 이동 |
| [간접광](14-lighting.ko.md) | ★★★★★ | ★★★★★ | 그늘에서의 반사색 |
| [원거리 그림자](15-shadows.ko.md) | ★★★★★ | ★★★★★ | 멀리서의 차폐와 전환 |
| [물과 수계](16-water.ko.md) | ★★ | ★★★★★ | 수심과 해안 경계 |
| [바람 시뮬레이션](18-weather.ko.md) | ★★★★★ | ★★★★ | 입자와 식생의 방향 |
| [환경 파티클](18-weather.ko.md) | ★★★★★ | ★★★★ | 먼지와 물보라의 경계 |
| [초대형 지형 LOD](19-large-world.ko.md) | ★★★★★ | ★★★★★ | 윤곽의 픽셀 오차와 균열 |
| [시간적 안정성](22-temporal.ko.md) | ★★★★★ | ★★★★★ | 횡이동 중 떨림과 잔상 |
| [환경 구도](24-composition.ko.md) | ★★★★★ | ★★★★★ | 가림과 개방, 역방향 동선 |

## 비교 절차

[사막·산맥 실측](landscape-guide.ko.md)에 같은 카메라에서 그린 대조 설정과 현재 월드를 나란히 두었다.

1. 게임 화면에서 관찰한 특징, [실제 현장 사진](../../references/README.md)에서 관찰한 특징과 Everlight의 목표를 따로 쓴다. 지형은 독자적으로 구성한다.
2. 사구는 낮은 사광과 역광, 산맥은 계곡 입구와 능선 위에서 비교한다. 렌즈와 카메라 높이 차이를 기록한다.
3. [검증 절차](26-validation.ko.md)를 따라 같은 월드에서 한 변수만 바꾼다. 채택 여부는 관찰과 비용 측정 후 정한다.
