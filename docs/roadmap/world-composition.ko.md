# Everlight 시네마틱 월드 개발 방향과 세션 인계

2026-12-18 · 기준 월드 [Romsdalen · 강이 열리는 골짜기](../../examples/studio/worlds/08-romsdalen.json) · [기능별 TODO와 연구 자료](../../examples/studio/docs/REALTIME.md)

**다음 세션에서 먼저 볼 것은 계곡 전체다.** 산등성이를 넘어가는 순간 수 km 너머의 설산, 구름 그림자가 흐르는 사면, 숲과 모래톱 사이로 굽어 흐르는 강이 한눈에 들어오는 장면을 목표로 한다. 가로 320픽셀로 축소해도 산의 규모와 강의 흐름이 읽히고, 눈높이로 걸어 들어가도 그 인상이 이어져야 한다.

> **새 세션에 전달할 요청** · [전체 작업 프롬프트](world-composition-prompt.ko.md)
>
> Goalify 없이 `docs/roadmap/world-composition-prompt.ko.md`를 읽고 그 지시에 따라 「강이 열리는 골짜기」의 첫 구현과 비교 촬영을 진행해 주세요. 잔디와 고해상도 텍스처의 도움을 줄여도 실제 풍경처럼 느껴지는지 네 가지 시각 테스트로 확인하고, 실제 엔진 화면을 채팅에 보여 주세요.

이 문서는 논의한 목표·관찰·기술 후보·작업 순서를 보존한다. 아래 8단계는 다음 개발을 위한 **제안**이다. 실제 구현 상태와 수용 기준은 [TODO](../../examples/studio/docs/REALTIME.md)의 개별 항목과 이 문서 후반의 검증 기록을 함께 확인한다.

## 1. 무엇을 보고 그래픽이 대단하다고 느끼는가

사용자가 제시한 기준은 붉은사막, 데스 스트랜딩, 레드 데드 리뎀션 2, 배틀필드 같은 게임에서 높은 곳에 올랐을 때 느끼는 세계의 규모와 현실감이다. 프로스트바이트는 배틀필드 등에 쓰이는 엔진으로, 기술과 저작 방식을 참고한다. 각 작품에서 얻고 싶은 것은 특정 장면의 복제보다 **멀리서도 실제 세계가 그곳에 있는 듯한 인상**이다.

- **첫눈에 읽히는 규모** — 가까운 사물, 강 건너편의 지형, 먼 설산이 겹치면서 크기와 거리를 짐작할 단서를 준다.
- **같은 장소라는 설득력** — 하천의 굽이, 퇴적물, 바위, 식생이 지형과 기후의 영향을 함께 받는다. 강이 왜 휘고 바위가 왜 그곳에 쌓였는지 설명할 수 있다.
- **빛이 만드는 주목도** — 그늘진 전경, 햇빛이 열리는 산등성이, 사이를 채운 옅은 안개가 시선을 이끈다. 화면 전체에 같은 대비를 주면 깊이가 줄어든다.
- **움직일 때의 연속성** — 산길에서 시야가 열리고, 구름·안개·물·수목이 같은 날씨에 반응한다. 멀리서 본 장소에 도착했을 때 형태와 분위기가 이어진다.
- **접근해도 유지되는 품질** — 돌에 다가가면 틈과 옆면, 젖은 면의 반사가 보인다. 근접 품질과 원경 품질을 각각 평가한다.

### 논의가 여기까지 온 과정

1. 처음에는 Unreal과 비교해 강과 지형의 경계선, 바위의 품질, 풍경 전체의 실사감이 부족했다. C++과 Three.js의 차이에 대한 질문에서 시작했다. 제품 목표는 TypeScript로 월드를 저작하고 고품질 실시간 렌더링을 제어하는 것이다. 현재 경로는 Three.js의 TSL로 GPU 프로그램을 구성하고 WebGPU와 WebGL 2에서 그린다.
2. AAA 렌더링 과제와 논문을 [단일 TODO](../../examples/studio/docs/REALTIME.md)에 기록하고, 나나이트와 같은 계열의 **가상화 지오메트리**를 진행했다. 큰 지형과 고밀도 스캔의 표현 수단을 확보했다.
3. 롬스달렌의 FPS, GPU 비용, 잔디 렌더링, 캐싱과 병렬 처리도 조사했다. 사용자는 현 단계에서 룩 개발을 우선하기로 했다. 비용은 기록하되 먼저 화면을 승인할 수 있는지 본다.
4. 잔디를 꺼도 성립하는 지표를 목표로 다층 PBR과 노이즈, 30cm 자갈 변위를 진행했다. 이 과정에서 근접 재질을 고쳐도 전경의 공간 구성이 크게 달라지지 않음을 확인했다.
5. 최종 방향은 **풍경 전체 → 중경 → 이동 중 연속성 → 근접 재질** 순으로 판단하는 것이다. 잔디를 끄는 것은 지형의 약점을 확인하기 위한 대조 조건이다. 최종 장면에서는 군락·숲·관목 등 생태계가 중요한 역할을 한다.

## 2. 기준 장면과 직접 비교한 결과

먼저 [라우마강 현장 사진](../references/alpine/rauma.jpg)과 [참고 사진 출처](../references/README.md)를 살펴본다. 절벽 앞에 겹쳐진 수목의 높이, 강의 굽이를 따라 길게 휘어진 밝은 모래톱, 젖은 가장자리와 육지의 관계에 주목한다. 현재 예제에는 예술적으로 조정한 지형과 다른 지역의 암석 스캔이 함께 쓰인다. 현장 사진과 카메라가 일치하는 측량 재현 장면으로 간주하지 않는다.

### 고정 카메라 실험

잔디와 지표 피복을 끈 월드에서 지형·배치·재질·노출·프레임을 고정하고 태양과 대기 조건을 바꿨다. 두 그림의 배치는 같다. 원본은 **WebGPU, 1200×500, 198프레임, 월드 시드 6284**로 촬영했다. 다음 이미지는 각 네 장을 한 화면에 모은 비교본이다.

| 위치 | 실험명 | 태양 방위각 | 고도 | 연무 haze | 계곡 안개 density | 구름 clouds |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 왼쪽 위 | day · 기존 설정 | 341° | 29° | 1.047 | 1.075 | 0.776 |
| 오른쪽 위 | cool | 273° | 16° | 0.56 | 0.62 | 0.671 |
| 왼쪽 아래 | amber | 24° | 14° | 0.49 | 0.71 | 0.61 |
| 오른쪽 아래 | north | 301° | 21° | 0.54 | 0.73 | 0.73 |

**강변의 낮은 시점** · `stones` 북마크. 카메라 `[3342, 2.422, 2194]`, 목표점 `[2726.339, 37.343, 1405.989]`, 시야각 47°.

![같은 강변에서 태양과 대기 조건을 달리한 네 화면](../stills/romsdalen-world-stones.png)

**강 위쪽의 조망** · `overlook` 실험 카메라. 카메라 `[3350.915, 12.4, 2220.029]`, 목표점 `[3327, 3, 2159.475]`, 시야각 43°. [지질 촬영용 카메라](../../examples/studio/host/geology.ts)의 `valley`와 같은 위치다.

![같은 조망에서 태양과 대기 조건을 달리한 네 화면](../stills/romsdalen-world-overlook.png)

**관찰**　왼쪽 위에서는 강둑이 밝고 평지의 돌이 고르게 드러난다. 오른쪽 위와 왼쪽 아래는 계곡 바닥이 깊은 그늘에 잠겨 먼 산이 상대적으로 선명해진다. 오른쪽 아래는 밝은 하늘, 오른쪽 사면의 햇빛과 강물이 시선을 나눈다. 네 안 모두 산 아래 넓은 평지와 바위 분포가 비슷하게 읽힌다. 다섯 변수를 함께 움직였으므로 어느 한 변수의 효과로 단정할 수 없다. 최종 조명도 아직 선정하지 않았다.

### 공통으로 남은 문제

| 관찰한 문제 | 다음 비교에서 확인할 것 |
| --- | --- |
| 산과 평지의 만남이 단조롭다 | 산기슭의 너덜, 선상지, 낮은 구릉이 절벽에서 강으로 연결되는가 |
| 산악 지형과 계곡 사이에 중간 규모의 지형이 부족하다 | **50m~3km** 안에서 서로 가리는 둔덕·하안 단구·지류와 보조 능선이 보이는가 |
| 바위가 넓은 땅에 흩뿌려진 듯 보인다 | 절벽 아래 낙석 군락, 물길에 쌓인 자갈, 크게 비워 둔 공간이 구별되는가 |
| 강 주변에 독립적인 생태계가 약하다 | 퇴적지·습지·관목·숲의 높이와 밀도가 수위와 지형을 따라 바뀌는가 |
| 원경에서 눈을 붙잡는 대상이 약하다 | 협곡의 입구, 설봉, 폭포 중 주목점 하나를 축소본에서도 찾을 수 있는가 |
| 빛과 그림자가 풍경을 충분히 분할하지 못한다 | 수 km 규모의 구름 그림자가 산과 평원을 가로지르며 밝은 면과 그늘을 나누는가 |

## 3. 화면 품질에 대한 12개 우선순위

아래 순위는 이 계곡에서 체감 품질에 미칠 영향에 대한 작업 가설이다. 제작 순서와 GPU 비용 순위는 별도로 관리한다.

| 순위 | 분야 | 기대하는 화면 변화 |
| ---: | --- | --- |
| 1 | World Composition · 세계 구성 | 공간의 규모와 시선을 이끄는 풍경 |
| 2 | Global Illumination · 전역 조명 | 주변 환경에서 돌아오는 빛으로 연결되는 공간 |
| 3 | Atmospheric Rendering · 대기 | 수십 km에 걸친 깊이와 원근감 |
| 4 | Large-Scale Terrain · 대규모 지형 | 산맥·협곡·평지가 형성된 과정의 설득력 |
| 5 | Biome & Ecosystem · 생물군계와 생태계 | 장소마다 다른 서식지와 자연스러운 군락 |
| 6 | Dynamic Weather · 동적 날씨 | 시간이 지나며 변하는 하늘과 땅 |
| 7 | Environmental Motion · 환경 움직임 | 바람·물·식생이 서로 반응하는 풍경 |
| 8 | Shadow & Occlusion · 그림자와 가림 | 바위와 수목의 무게, 접지감과 입체감 |
| 9 | World Density · 세계 밀도 | 밀집한 곳과 빈 곳이 교차하며 생기는 탐험 욕구 |
| 10 | Cinematic Imaging · 영상 표현 | 노출, 색, 밝은 영역과 그늘의 일관성 |
| 11 | Temporal Stability · 시간축 안정성 | 이동·회전·전환 시 떨림, 잔상, 튀는 변화 억제 |
| 12 | Material & Geometry · 재질과 형상 | 가까이 가도 유지되는 표면과 윤곽의 품질 |

앞으로 1~7의 비중을 높인다. 8~12는 첫 장면의 설득력을 지키는 검증 항목으로 계속 사용한다.

## 4. 대규모 시스템별 기술 목록

### 4.1 세계 구성 · World Composition

| 기법 | 계곡에서 맡을 역할 |
| --- | --- |
| Macro Terrain Composition | 주 산맥, 보조 능선, 계곡과 하천의 큰 배치 |
| Landmark System | 멀리서도 방향을 가늠할 수 있는 독특한 설봉·절벽·폭포 |
| Vista Generation | 시야가 열리는 고개, 굽이, 전망대 후보 생성 |
| Silhouette Composition | 능선의 높이와 간격, 겹침으로 깊이 표현 |
| Negative Space | 비워 둔 수면과 평원으로 주변 지형의 크기 강조 |
| Visual Hierarchy | 가장 먼저 볼 대상과 그 뒤를 받치는 경관 구분 |
| Leading Lines | 강과 길, 산기슭의 방향이 시선을 목적지로 유도 |
| Occlusion & Reveal | 이동 중 전경에 가려졌던 계곡과 설산을 차례로 노출 |
| Scale Reference | 나무, 유목, 구조물 등 익숙한 크기의 물체로 거리 감각 제공 |

**거리별 구성 예시**　아래 거리는 장면을 설계하기 위한 예시다. 렌더러의 고정 LOD 경계로 사용하지 않는다.

| 거리 | 계획한 대상 |
| ---: | --- |
| 15km | 설산, 빙하, 구름에 가려진 산맥 |
| 8km | 여러 겹으로 중첩되는 능선 |
| 3km | 폭포와 거대한 수직 절벽 |
| 1km | 침엽수림과 협곡 |
| 500m | 강의 굽이와 모래톱 |
| 200m | 빙하 퇴적지와 바위 군락 |
| 50m | 관목과 습지 |
| 10m | 강둑과 유목 |
| 1m | 암석과 자갈 |

### 4.2 지질과 물길 · Large-Scale Geological Simulation

[산악 지형](../../packages/engine/src/alpine.ts), [배수망](../../packages/engine/src/drainage.ts), [바위 배치와 지표 질의](../../packages/engine/src/rocks.ts)에서 시작한다. 아래 항목은 T04–T07, T12, W06–W09, W14, M19–M23과 연결된다.

| 기술 | 자연에서 찾을 흔적 |
| --- | --- |
| Hydraulic Erosion · 수력 침식 | 빗물과 흐르는 물이 사면을 깎은 골 |
| Thermal Erosion · 열적 침식 | 안식각을 따라 무너져 완만해진 사면 |
| Glacial Erosion · 빙하 침식 | 넓은 U자 계곡과 급경사 벽 |
| River Network Generation · 하천망 생성 | 작은 지류가 본류로 합류하는 흐름 |
| Watershed Simulation · 유역 시뮬레이션 | 분수계와 집수 면적에 따른 유량 차이 |
| Sediment Transport · 퇴적물 이동 | 유속과 굽이에 따른 침식·운반·입도 변화 |
| Talus Formation · 암설 형성 | 절벽 아래 부채꼴로 쌓인 파쇄석 |
| Rockfall Simulation · 낙석 | 공급원, 이동 경로, 멈춘 위치가 드러나는 군락 |
| Geological Stratification · 지층 구조 | 절벽과 인접 노두에 걸쳐 이어지는 층리 |
| Floodplain Generation · 범람원 | 강이 넘친 흔적, 낮은 습지와 옛 물길 |
| Alluvial Fan Generation · 선상지 | 지류가 평지에 닿으며 넓게 펼친 퇴적 지형 |
| Canyon Formation · 협곡 | 지층과 침식에 따라 좁아지고 열리는 물길 |

### 4.3 생물군계와 생태계 · Biome & Ecosystem

기온·강수량·일조량·풍향·습도를 지질·토양·수분·배수와 결합한다. 출력은 침엽수림, 관목 군락, 고산 초원, 습지, 암석 지대, 이끼 지대와 만년설의 분포다. V01–V12를 참고한다.

| 기술 | 역할 |
| --- | --- |
| Biome Graph | 생물군계 간 의존 관계와 전이 규칙 |
| Climate Map | 지역별 기온·습도·강수·일조 분포 |
| Ecological Succession | 시간과 환경 변화에 따른 식생 성장과 천이 |
| Vegetation Competition | 빛과 면적을 둘러싼 개체 간 경쟁 |
| Forest Canopy Simulation | 수관의 높이, 밀도, 아래층 그늘 |
| Species Distribution | 수종별 서식 범위와 생육 조건 |
| Natural Clustering | 씨앗의 확산과 지형을 반영한 군락 |
| Disturbance Simulation | 산사태·홍수·화재 뒤 남는 빈자리와 회복 |
| Large-Scale Vegetation Rendering | 수 km 거리와 수백만 개체를 목표로 한 광역 표현 |
| HLOD & Impostor | 먼 숲을 군집 단위로 단순화하면서 수관선·밀도·색 유지 |

Guerrilla는 작가가 그래프로 배치 규칙을 작성하고 GPU가 플레이어 주변 환경을 생성하는 방식을 소개했다. 수목·암석과 소리, 효과, 야생동물, 게임플레이 요소까지 연결한 사례다. [GPU-Based Procedural Placement in Horizon Zero Dawn](https://www.guerrilla-games.com/read/gpu-based-procedural-placement-in-horizon-zero-dawn)

### 4.4 대기권과 날씨 · Planetary Atmosphere

[고산 대기와 구름](../../src/three/weather.ts), [계곡 안개](../../src/three/valley-fog.ts), A01–A12와 S10을 검토한다. **수 km의 구름 그림자**를 우선 실험한다. 앞쪽은 그늘, 한쪽 산등성이는 햇빛, 그 사이에는 얇은 안개가 있는 조건에서 구름과 지면의 명암이 함께 움직이는지 본다.

| 기술 | 화면에서 볼 변화 |
| --- | --- |
| Rayleigh Scattering | 푸른 하늘과 먼 물체의 색 변화 |
| Mie Scattering | 태양 주변 산란과 연무 |
| Multiple Scattering | 대기 중 빛의 다중 산란과 그늘의 밝기 |
| Aerial Perspective | 거리에 따른 대비·채도·색 변화 |
| Volumetric Clouds | 깊이와 부피를 가진 구름 |
| Cloud Self-Shadowing | 구름 내부의 입체적인 명암 |
| Cloud Ground Shadows | 산·숲·평원·강을 연속적으로 가로지르는 그림자 |
| Volumetric Fog | 공간의 깊이와 빛에 반응하는 안개 |
| Valley Fog | 계곡 아래에 머물거나 골을 따라 흐르는 안개 |
| Local Fog Volumes | 폭포·숲·습지 주변의 국소 안개 |
| Crepuscular Rays | 구름이나 산 사이를 통과한 빛줄기 |
| Weather Fronts | 원경에서 접근하는 비구름과 폭풍 전선 |

프로스트바이트가 하늘·대기·구름의 광학적 특성과 조명을 연결하고 제작자에게 제어 수단을 제공한 방법을 참고한다. [Physically Based Sky, Atmosphere and Cloud Rendering in Frostbite](https://media.contentapi.ea.com/content/dam/eacom/frostbite/files/s2016_pbs_frostbite_sky_clouds.pdf#page=32)

### 4.5 전역 조명 · Global Illumination

햇빛을 받은 사면에서 계곡으로 돌아오는 빛, 초원 옆 암석에 묻는 녹색, 하늘이 보이는 그늘의 푸른빛을 기준으로 삼는다. 현행 [직접광 BRDF](../../src/three/brdf.ts)와 [고산 지표의 근사 주변광](../../src/three/alpine.ts)을 구분한다. I01–I11, S01–S11, R01–R08에서 관련 실험을 찾을 수 있다.

| 후보 | 검증할 역할 |
| --- | --- |
| Dynamic Diffuse Global Illumination (DDGI) | 시간대가 바뀌는 지형의 확산 간접광 갱신 |
| Radiance Cascades | 거리와 방향에 따라 다른 해상도로 복사휘도 전달 |
| Screen Space Global Illumination (SSGI) | 가까운 표면 사이의 간접광과 화면 밖 누락 |
| Irradiance Probes | 공간별 조사도를 저장하고 그늘에서 보간 |
| Radiance Cache | 여러 프레임과 위치에서 재사용할 조명 정보 |
| Voxel Cone Tracing | 부피로 단순화한 장면의 간접광·가림 |
| Multi-Bounce Lighting | 여러 표면을 거친 반사광 |
| Sky Occlusion | 계곡과 숲에서 보이는 하늘의 비율 |
| Directional Ambient Occlusion | 가려지지 않은 방향에 따른 주변광 |
| Terrain Horizon Occlusion | 지평선을 막는 능선이 줄이는 하늘빛과 햇빛 |
| Diffuse Color Bleeding | 흙·초원·바위 사이에서 번지는 색 |
| Specular Global Illumination | 거칠기와 시선에 따른 주변 환경 반사 |
| Dynamic Reflection Probes | 이동하는 날씨와 변하는 하늘을 반영하는 지역별 반사 |

첫 조합 후보는 광역 지형의 하늘 가림, 간접광 프로브, 근거리 화면 공간 GI다. 한 번에 한 방법을 더하며 누광, 화면 밖 정보 손실, 시간축 안정성, 반사와 GPU 비용을 대조한다. 모든 기법을 동시에 켠다는 결정은 없다.

### 4.6 살아 움직이는 세계 · Living World

한 지역의 바람을 여러 시스템이 공유하게 한다. 구름과 나뭇잎은 반응 속도와 고도가 다르므로 같은 입력에서 각자의 지연·크기·방향을 계산한다.

```text
광역 바람장 (Global Wind Field)
├─ 구름 이동 → 지면을 지나는 구름 그림자 → 안개 이동
├─ 숲의 흔들림 → 낙엽과 꽃가루 → 초원의 물결
└─ 수면 파동 → 물보라 → 강변 갈대의 움직임
```

비가 접근하면 산 중턱에 낮은 구름이 형성되고, 젖은 지면과 웅덩이가 늘고, 지연을 두고 강의 유량과 탁도가 변한다. 날씨가 갠 뒤에는 배수·일조에 따라 마르는 속도가 달라진다. 같은 바람과 강우를 지표·수면·식생·입자·환경음에서 확인한다.

펄어비스의 붉은사막 BlackSpace Engine 공개 시연은 실시간 조명과 대기 산란, 유체 기반 안개, 환경에 반응하는 얕은 물, 바람을 받는 옷과 머리카락을 다룬다. 소개된 기능과 우리 엔진의 제안을 구분한다. [펄어비스 GDC 2025 기술 소개](https://crimsondesert.pearlabyss.com/en-us/News/Notice/Detail?_boardNo=40)

## 5. Frostbite에서 참고할 저작 방식과 TypeScript 설계

EA의 GDC 2023 발표에서는 Battlefield 2042와 EA Sports PGA Tour 등에서 쓰인 **Frostbite Terrain Procedural Framework**를 소개한다. 작가는 서로 의존하는 데이터 레이어로 지형 형태, 재질 선택과 속성, 지형과 물체의 접합, 오브젝트 분포를 제어한다. GPU 기반 비파괴 합성과 게임 속 개체가 지형에 영향을 주는 구조가 핵심 참고점이다. [From Battlegrounds to Fairways](https://www.gdcvault.com/play/1029086/From-Battlegrounds-to-Fairways-Terrain)

### Everlight에 제안한 의존 관계

```text
World Graph                 월드 시드, 실측 표고, 작가가 지정한 위치와 경계
  ↓
Geological System           지질, 지층, 경사, 곡률, 침식
  ↓
Hydrology System            유역, 하천망, 유량, 퇴적, 수분
  ↓
Climate System              지역 기후, 일조, 강수, 바람
  ↓
Ecosystem System            서식지, 군락, 경쟁, 천이
  ↓
Environment Composer        자연 분포와 수동 편집 레이어를 합성
  ├─ Terrain                지형
  ├─ Material               재질
  ├─ Forest                 식생과 숲
  ├─ Water                  강과 물
  └─ Atmosphere             대기와 기상
  ↓
Cinematic Renderer          Studio · Player · 프레임 캡처
```

예를 들어 강의 굽이를 편집하면 퇴적면, 젖은 지표, 관목의 경계와 물속 돌의 배치도 같은 자료를 따라 바뀌어야 한다. 원본 표고와 작가의 수동 편집을 보존하고 변경된 영역만 다시 평가하는 방식을 검토한다. 이 그림은 데이터 의존 관계를 설명한다. 모든 단계를 매 프레임 순차 실행할 필요는 없다.

### 제안한 월드 저작 예시

다음은 설계 스케치다. 현재 런타임에서 호출 가능한 함수 목록은 [코어 문서](../guides/architecture/core.ko.md)와 [실제 월드 스키마](../schemas/world.schema.json)를 따른다. 아래 수치도 방향을 보여 주는 예시다.

```ts
const valley = world({
  geology: glacialValley({
    mountainRange: 24000,
    erosion: 0.85,
    sediment: 0.72,
  }),
  hydrology: mountainRiver({
    source: 'glacier',
    meandering: 0.64,
    floodplain: true,
  }),
  ecosystem: nordicAlpine({
    forestLine: 780,
    wetland: true,
    succession: 0.86,
  }),
  atmosphere: northernAtlantic({
    cloudCoverage: 0.72,
    valleyFog: true,
    movingShadows: true,
  }),
})
```

## 6. 제안한 개발 로드맵 8단계

[TODO의 P0–P8](../../examples/studio/docs/REALTIME.md#개발-순서)은 기술별 도입 순서를 관리한다. 여기서는 화면을 어떤 단위로 완성할지 정한다.

| 단계 | 개발 과제 | 한 단계가 끝날 때 보여 줄 결과 |
| ---: | --- | --- |
| 1 | World Composition | 먼 거리에서 읽히는 실루엣과 중경, 고개가 열리는 이동 장면 |
| 2 | Atmospheric Scattering & Cloud Shadows | 지형 위를 지나가는 구름 그림자와 거리별 원근감 |
| 3 | Geological & Hydrology System | 산의 침식, 물길, 범람원, 강의 굽이와 퇴적이 이어지는 유역 |
| 4 | Procedural Biome System | 수위·고도·토양에 따라 다른 생태계가 전이하는 경관 |
| 5 | Dynamic Global Illumination | 시간대에 따라 계곡과 숲의 그늘, 반사광이 바뀌는 장면 |
| 6 | Large-Scale Forest Rendering | 수 km의 수관선이 가까운 개별 수목으로 자연스럽게 전환되는 이동 촬영 |
| 7 | Dynamic Weather & Living World | 바람과 비에 구름·안개·나무·지표·강이 함께 반응하는 시간 경과 |
| 8 | Cinematic Camera & Temporal Rendering | 정지 화면의 완성도가 이동·회전·노출 변화에도 유지되는 영상 |

**첫 실험은 1단계와 2단계를 짝지어 진행한다.** 기준 장면을 저장하고 지형만 바꾼 안, 조명만 바꾼 안, 두 변경을 합친 안을 나란히 본다. 승인 전에는 예제의 기존 카메라와 조명값을 재현할 수 있게 유지한다.

## 7. 품질을 판단하는 방법

| 촬영 거리 | 관찰 대상 | 실패 징후 |
| --- | --- | --- |
| 10~30km | 산맥의 규모와 대기 원근감 | 모든 능선이 한 장으로 뭉개지거나 하늘과 경계가 사라짐 |
| 1~10km | 능선 중첩, 구름 그림자, 지형의 깊이 | 같은 밝기와 대비가 거리 끝까지 지속됨 |
| 100m~1km | 숲·강·계곡의 큰 배치 | 중경이 비거나 강이 지형 위의 띠처럼 보임 |
| 10~100m | 환경 밀도, 군락과 빈 공간 | 크기와 간격이 일정한 복제물처럼 보임 |
| 1~10m | 개별 형태, 무게와 재질 | 바위가 뜨거나 지면과의 경계가 잘린 듯 보임 |
| 30cm | 미세 표면, 시차와 실제 입체감 | 카메라를 낮춰도 자갈의 옆면과 틈이 보이지 않음 |

### 첫 장면의 판정 절차

1. **축소본** — 가로 320px로 줄이고 종횡비를 유지한다. 설명 없이 본 사람이 어디를 먼저 보는지, 강의 방향과 산의 크기를 짐작할 수 있는지 확인한다. 축소본은 구도 검사에 사용한다.
2. **원본** — 같은 프레임의 전경·중경·원경을 비교한다. 흑백에서도 큰 명암 구성이 남는지, 안개가 사면 디테일을 모두 가리지는 않는지 확인한다.
3. **이동** — 조망에서 강으로 내려와 눈높이로 걷고 시야를 돌린다. 능선 너머의 시야 변화, 가림과 시차, 그림자 격자, LOD 전환, 반사, 떨림과 잔상을 기록한다.
4. **거리와 기상 분리** — 시드·카메라·프레임·노출·해상도·렌더 패스를 맞춘다. 먼저 잔디를 끄고 지형을 확인한 뒤 식생을 켜서 군락 효과를 분리한다. 조명 실험에서는 태양 방향, 고도, 연무, 안개, 구름을 각각 바꾼다.
5. **독립 검증** — 실사 원자료, 고정 시점 캡처, 재방문 픽셀 비교, 셰이더 검증과 CPU/GPU 계측을 같이 남긴다. 픽셀 재현성은 안정성의 증거이며 아름다움과 실사감은 별도 판정한다.
6. **근접** — 마지막에 30cm 검사를 실행해 지표 회귀를 찾는다. 세부 재질이 통과해도 중경이 비어 있으면 계곡 전체는 계속 작업한다.

## 8. 앞선 작업과 검증 기록

**인계 기준**　2026-12-18, `/Users/danghamo/Documents/gituhb/horizon`의 `main`, HEAD `ef6758c`. 로컬의 `origin/main` 추적 참조도 같은 커밋이었다. 이후의 날씨 캐시·다층 지표·자갈·Studio·테스트와 이 인계 자료에는 **아직 커밋되지 않은 변경과 새 파일**이 있다. 같은 폴더에서 새 세션을 열고 `git status --short`로 확인한다. 커밋만 새로 체크아웃하면 아래와 같은 상태가 재현되지 않는다.

이 시점의 [기능 원장](../../examples/studio/docs/REALTIME.md)은 12개 분야 172개 기능 중 37개의 수용 기준을 확인했다. 미확인 135개에는 일부 구현한 기능이 포함된다. 렌더링 기반 9개, HDR 1개, 바위 재질 3개, 강물 7개, 가상화 지오메트리 17개를 확인했다. 부록은 이 시점의 목록을 보존한다. 이후 진행 상황은 TODO에서 계속 관리한다.

### 8.1 TypeScript와 렌더링 기반

처음 질문은 C++ 엔진에서 보던 품질이 왜 Three.js에서는 저절로 나오지 않느냐는 것이었다. 언어 선택만으로 이 차이를 설명하기 어렵다. 이 프로젝트에서는 월드 데이터·제작 도구·패스와 자원 관리를 TypeScript가 맡고, 정점·픽셀·컴퓨트 연산은 GPU가 수행한다. CPU에서 제출할 수 있는 작업량, GPU 기능과 메모리 한도, 데이터 제작 품질, 조명과 후처리, 거리별 표현을 각각 검증해야 한다. WebGPU를 주 경로로 두고 WebGL 2의 대체 경로와 차이는 기록한다.

- [월드](../../packages/engine/src/world.ts)와 [런타임](../../packages/engine/src/runtime.ts)을 Studio·Player·캡처가 함께 쓴다. [렌더러](../../src/three/renderer.ts)에서 Three.js·TSL과 필요한 WGSL을 연결한다.
- 렌더 그래프, 자원 재사용, MRT 표면 버퍼, 깊이 피라미드, HDR 출력, 진단·GPU 타이밍, 바위의 화면 오차 기반 LOD와 GGX, 강의 수심·굴절·흡수·반사·경사면 피복을 검증해 왔다. 수조 검사를 통과해도 실제 강 전체에서 물가가 자연스러운지는 현장 사진과 대조한다.
- 남은 검증에는 통합 메모리 제어(E12), 변형 물체의 모션 벡터와 시간축 복원(H01·H02·H04–H07), GPU 가시성·LOD 전환(G06·G10), 수위·파고 변화(W07·W08)가 있다.

### 8.2 가상화 지오메트리

나나이트 같은 방식의 일반 명칭으로 **Virtualized Geometry**를 사용했다. 화면 오차에 맞춰 계층의 일부를 선택하고, 필요한 페이지만 상주시킨다. 미도착 영역은 부모 메시를 유지한다. [논문과 기술 발표 목록](../guides/studies/rendering/virtual-geometry-papers.json)과 [구현 기록](../../examples/studio/docs/REALTIME.md)을 함께 읽는다. 앞서 별도로 요청한 후속 5개 과제는 모두 해당 범위의 수용 기준에 체크되어 있다.

| ID | 보관할 과제 | 확인 범위 |
| --- | --- | --- |
| G17 | GPU Cluster DAG 순회 | 그룹 의존성, 화면 오차, GPU 간접 그리기, CPU 선택 결과 대조 |
| G18 | 압축 정점·클러스터의 GPU 직접 스트리밍 | 페이지 단위 전송·해제, 요청 취소와 슬롯 재사용, 예산과 부모 유지 |
| G19 | 수백만 삼각형의 고밀도 실사 스캔 | 원본 출처·해시·면 수와 실제 선택해 그린 면 수 구분 |
| G20 | 산악 지형 전체 가상화 | 근경에서 외곽 링, 경계·강·그림자·반사·충돌·원점 이동 |
| G21 | 마이크로폴리곤과 변위 | 화면 오차에 따른 세분화, 정점 변위, 윤곽·이음새와 삼각형 예산 |

가상화 경로의 검증과 기본 예제에서 어떤 기능이 켜지는지는 구별한다. 시네마틱 실행 옵션에는 직접 스트리밍·지질·지형 페이지·미세 변위·강 흐름이 추가된다. 기본 예제와 섞어 성능을 비교하지 않는다.

### 8.3 성능 조사와 최적화를 멈춘 이유

아래는 **다층 지표와 근접 자갈 변경 전**의 30초 보행 기록이다. Apple M1 Max, macOS 26.2, Chromium 156.0.8078.4, MSAA 4×에서 캡처와 GPU 완료 대기 없이 재생 콜백 간격을 측정했다. 이후 버전의 FPS는 다시 측정해야 한다.

| 내부 해상도 | API | 재생한 프레임 수 | 평균 프레임률 | 프레임 간격 p50 / p95 |
| --- | --- | --- | --- | --- |
| 1920×800 | WebGPU | 1,193 | 39.74fps | 25.9 / 27.7ms |
| 1920×800 | WebGL 2 | 836 | 27.85fps | 36.5 / 38.9ms |
| 1728×720 | WebGPU | 1,338 | 44.59fps | 22.8 / 24.7ms |
| 1728×720 | WebGL 2 | 926 | 30.83fps | 33.0 / 35.3ms |
| 1536×640 | WebGPU | 1,503 | 50.08fps | 20.6 / 21.8ms |
| 1536×640 | WebGL 2 | 1,066 | 35.50fps | 28.9 / 30.6ms |

별도 370–405프레임 측정에서 1920×800 WebGPU 적용군의 CPU 제출 중앙값은 3.6ms, GPU 쿼리 중앙값은 28.97ms였다. WebGL 2의 GPU 타이머 표본은 무효였다. 이 수치만으로 특정 패스의 비용 순위를 정할 수 없다. 30fps는 33.3ms, 60fps는 16.7ms가 기준이다.

- 잔디의 불필요한 제출과 넓은 픽셀 영역을 반복 계산하는 하늘·안개, 반사 경로를 조사했다. 잔디를 끈 대조군으로 얻는 시간과 화면 차이를 따로 본다.
- 현재 작업 트리의 [계곡 안개](../../src/three/valley-fog.ts)는 WebGPU에서 160×80 방향의 63개 구간을 적분해 160×80×64 RGBA16F 격자에 누적한다. 스테이지당 6.25MiB다. 본 화면과 반사는 습도 계산을 공유한다. WebGL 2는 픽셀별 계산을 유지한다.
- [하늘 캐시](../../src/three/weather.ts)는 투영·시점·조명·구름·바람·출력 크기 등 입력이 같을 때 본 화면과 반사의 HDR 결과를 따로 재사용한다. `render.passes.weatherCache: false`로 대조한다. [정확도 검사](../../examples/studio/tests/weather-cache.mjs)와 [성능 검사](../../examples/studio/tests/weather-bench.mjs)를 분리한다.
- 사용자는 룩 개발을 우선하기로 했다. 다음 성능 비교는 같은 구도와 품질에서 삼각형 수, 호출 수, 패스별 GPU 시간, CPU 제출, 메모리, 연속 재생 p50·p95를 기록한다. 미관을 확정하기 전부터 잔디 밀도나 해상도를 일괄 낮추지 않는다.

### 8.4 다층 절차적 PBR과 노이즈

논의한 기술은 높이 기반 혼합, 확률적 타일링, 삼축 투영, 광역 변화, 디테일 노멀, RNM, 절차적 재질 마스크, 곡률 마스크, 퇴적 지도, 젖음 모델, 시차 차폐 매핑(POM), 미세 변위, 가상 텍스처링, 텍스처 배열, 메시와 지형의 경계 혼합이다.

**제작 순서**　PBR 원본 보존 → TypeScript 레이어 컴파일 → 높이 기반 혼합 → 확률적 타일링 → 절차적 마스크 → 바위와 지면 연결 → 지표 미세 변위 → 가상 텍스처링 → 재질 편집기 → 룩 승인 후 최적화.

아래 12개 층과 17개 패턴 후보는 최종 설계를 위해 정리한 것이다. 실제 지형에서 침식·유량·곡률을 얻고 노이즈로 경계와 미세 분포를 조절한다.

| 순서 | 표면 | 분포를 결정하는 입력 |
| --- | --- | --- |
| L0 | 기반 암반 | 지질·절리·암석 방향 |
| L1 | 풍화 암석 | 침식과 노출 시간 |
| L2 | 파쇄석 | 경사·절벽 아래 퇴적 |
| L3 | 자갈 | 유속·수로·퇴적 |
| L4 | 모래 | 낮은 유속과 굽이 안쪽 |
| L5 | 토양 | 평탄도와 퇴적 깊이 |
| L6 | 진흙 | 수분과 배수 |
| L7 | 이끼 | 습도·그늘·바위 틈 |
| L8 | 풀과 부식토 | 토심과 일조. 잔디 없는 기준에서는 풀을 끈다 |
| L9 | 눈 | 고도·경사·풍향 |
| L10 | 수막 | 강우·수면 거리·공기 노출 |
| L11 | 미세 표면 | 균열·입자·요철과 픽셀 크기 |

| 패턴 후보 | 지표에서의 역할 |
| --- | --- |
| Hash / White Noise, Sparse Impulse / Splatter | 불규칙한 광물 입자와 얼룩의 중심 분포 |
| Value, Gradient / Perlin, Simplex / OpenSimplex | 연속적인 습도와 토양 변화, 3차원 원석 내부의 결 |
| fBm, Ridged Multifractal, Billow | 큰 지질 변화, 날카로운 능선, 둥근 흙덩이 |
| Worley F1, F2−F1, Voronoi | 자갈 중심과 경계, 다각형 절리와 균열 |
| Domain Warp, Curl Noise, Flow Noise | 휘어진 광맥과 흐름을 따라 굽는 퇴적 띠 |
| Anisotropic Noise, Gabor | 방향성이 있는 모래결과 층리 |
| Blue Noise | 표본 위치 분산용. 입자 색이나 퇴적량과 분리한다 |

**현행 경로**　[원본 목록](../../examples/studio/assets/tundra/sources.json)과 [가공 스크립트](../../examples/studio/scripts/bake-materials.mjs)에서 1K 암반·자갈·모래·지의류 4종을 준비한다. [두 텍스처 배열](../../src/three/bank-maps.ts)에 알베도 RGB·AO와 법선 XY·거칠기·상대 높이를 담는다. [다층 재질](../../src/three/layered-material.ts)은 높이로 섞고 수막을 적용한다. 암반·자갈·모래에는 확률적 타일링을, 절벽에는 삼축 투영을 쓴다. 시드 기반 Value, 6옥타브 fBm, Worley F2−F1, 도메인 워프, 능선 변환과 수로 방향 비등방성 표본을 사용한다.

### 8.5 자갈을 30cm에서 확인하기 위한 여섯 과제

| ID | 과제 | 현재 적용 범위와 남은 검증 |
| --- | --- | --- |
| M26 | 4K–8K PBR 원본 | [2m 폭 자갈 스캔과 출처](../../examples/studio/assets/alpine/gravel/NOTICE.txt)의 4K 색·법선과 1K 높이·AO·거칠기를 사용한다. 8K와 동일 조건 비교가 남았다. |
| M27 | 미세 변위와 실제 입체 자갈 | [카메라 주변 2.5m 지표](../../src/three/gravel.ts)를 약 3.91mm 간격으로 변위한다. 연속 높이장이므로 개별 돌의 분리된 옆면과 틈, 패치 경계와 이동 시 전환을 확인해야 한다. |
| M28 | 침식·곡률·퇴적량 기반 분포 | 경사·수면 높이·배수·수로 방향에 따라 퇴적 띠를 만든다. 입도별 운반과 퇴적물 수지 검증이 남았다. |
| M29 | 바위·지면 정밀 접합 | [96m 범위의 512² 접촉 높이](../../src/three/ground-contact.ts)로 흙 부착을 근사한다. 큰 바위와 미세 변위 지표의 높이 공유, 수위·경사 변화 검사가 필요하다. |
| M30 | 다중 스케일 RNM | [자갈 재질](../../src/three/gravel-material.ts)의 두 주파수 법선을 합성한다. 변위면, 축 방향과 이동 중 반짝임을 확인한다. |
| M31 | 레이어별 실시간 편집기 | [Studio 환경 탭](../../examples/studio/app/Inspector.tsx)의 `terrain.materialLayers`에서 암반·자갈·모래·지의류·디테일·높이를 조절한다. 레이어 단독 보기와 원복·저장·재로드 검증이 남았다. |

**이전 실행 기록**　근접 작업 당시 `npm run check`와 `npm run build`가 성공했고 `npm test` 241개, `test:shaders`의 9개 월드와 시네마틱 모드에서 서로 다른 프래그먼트 셰이더 89개가 통과했다. 당시의 검사 결과이며 이 문서를 작성하면서 엔진 검사를 재실행하지 않았다.

- [근접 검사](../../examples/studio/tests/gravel.mjs)는 Apple M1 Max, Chromium 159.0.8154.59, 1440×810, 198프레임에서 WebGPU와 WebGL 2를 비교했다. `macro`와 `silt`는 카메라에서 기준 지형 목표점까지 30cm, `bankLow`는 기준 지면에서 높이 30cm다. 가장 돌출된 자갈까지의 거리는 다르다.
- 다른 시점을 거쳐 `macro`로 복귀한 동일 API 내 비교에서 평균·p99·최대 픽셀 차이는 0이었다. WebGL 2 기록에서 `macro`의 호출 수는 134→152, 제출 삼각형은 3,256,947→5,994,483이었다. 패스 합계이며 고유 자갈 면 수와 다르다.
- **미해결 기록**　이전 지질 경로의 `npm --prefix examples/studio run test:geology -- --terrain --micro --flow --capture --cycles`에서는 `stones` 캡처 비교가 실패했다. `artifacts/opt/geo.log`의 평균 차이 0.01881, p99 1, 최대 34를 기록해 둔다. 위 근접 검사와 다른 경로이므로 최신 상태에서 별도로 재검사한다.

## 9. 새 세션에서 재현하는 순서

### 9.1 기준 월드 열기

저장소 루트에서 실행한다. 아래 Chrome 경로는 이전 macOS 실기 환경의 예다. 실제 환경에서 경로를 확인한다. `artifacts/`는 Git 추적 대상에서 제외되며 같은 이름의 로컬 실험 결과는 재실행하면 갱신된다. 보존할 실험은 다른 경로에 복사해 둔다.

```sh
git status --short
git log -1 --oneline
export CHROMIUM_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
export NATIVE_GPU=1
npm --prefix examples/studio run build
npm --prefix examples/studio run test:gravel
```

[기본 월드](../../examples/studio/worlds/08-romsdalen.json)는 `render.passes.layeredMaterials`와 `gravelRelief`가 켜져 있고 잔디가 남아 있다. `test:gravel`은 복제본에서 지표 피복·잔디·셸·풀 그림자를 끄고 식생 인스턴스 0을 확인한다. `artifacts/close/webgpu/base.json`은 자갈 변위를 끈 조건, `relief.json`은 켠 조건이다. 2절의 촬영에는 후자를 썼다.

아래 명령은 각각 별도로 실행한다. Studio에서는 롬스달렌을 열고 속성(I) → 환경에서 렌더 패스를 본다. Player의 `F8`과 `Shift+F8`로 진단 화면을 순환하고 백틱 키로 성능 패널을 연다.

```sh
# 에디터
npm --prefix examples/studio run dev

# 기본 월드
npm --prefix examples/studio run play:romsdalen -- --bookmark=stones --paused --gate

# 잔디를 끈 비교용 월드
npm run player -- --open=artifacts/close/webgpu/relief.json --bookmark=stones --paused --gate

# 가상화와 지질 경로가 포함된 별도 시네마틱 설정
npm --prefix examples/studio run play:cinematic -- --bookmark=valley --paused --gate
```

### 9.2 두 카메라와 네 가지 조명 재촬영

`test:gravel`로 월드 파일을 만든 뒤 저장소 루트에서 실행한다. [테스트 호스트](../../examples/studio/tests/landscape-host.mjs)와 실제 렌더러를 사용한다. `overlook`은 이 실험에서 만든 이름이다. 결과는 `artifacts/close/` 안의 `day-stones.png`부터 `north-overlook.png`까지 개별 PNG 8장이다. 2절의 비교본은 각 시점별로 day·cool을 윗줄에, amber·north를 아랫줄에 배치했다. 아래 명령은 비교본을 덮어쓰지 않는다.

```sh
node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { onLandscape } from './tests/landscape-host.mjs'

const world = JSON.parse(await readFile('artifacts/close/webgpu/relief.json', 'utf8'))
const overlook = {
  frame: 198,
  pose: { eye: [3350.915, 12.4, 2220.029], target: [3327, 3, 2159.475], fov: 43 },
}
const rows = [
  ['day',   341, 29, 1.047, 1.075, 0.776],
  ['cool',  273, 16, 0.560, 0.620, 0.671],
  ['amber',  24, 14, 0.490, 0.710, 0.610],
  ['north', 301, 21, 0.540, 0.730, 0.730],
]
await onLandscape({ width: 1200, height: 500, gl: false }, async ({ load, page, errors }) => {
  for (const [id, azimuth, elevation, haze, density, clouds] of rows) {
    Object.assign(world.environment, { azimuth, elevation, haze, clouds })
    world.environment.mist.density = density
    await load(world, true)
    for (const [name, camera] of Object.entries({ stones: 'stones', overlook })) {
      const { image } = await page.evaluate(k => go.snapshot(k), camera)
      await writeFile('artifacts/close/' + id + '-' + name + '.png', Buffer.from(image, 'base64'))
    }
  }
  assert.deepEqual(errors, [])
})
NODE
```

### 9.3 변경 후 확인

```sh
npm run check
npm test
npm --prefix examples/studio run build
npm --prefix examples/studio run test:shaders
npm --prefix examples/studio run test:materials
npm --prefix examples/studio run test:materials -- --gl
npm --prefix examples/studio run test:gravel
npm --prefix examples/studio run test:gravel -- --gl
npm --prefix examples/studio run test:geology -- --terrain --micro --flow --capture --cycles
npm --prefix examples/studio run bench:river -- --playback
```

[재질 검사](../../examples/studio/tests/materials.mjs)는 `stones`·`shoal`·`soil`·`grains`를 `artifacts/materials/{webgpu,webgl}/`에 저장한다. [근접 검사](../../examples/studio/tests/gravel.mjs)는 `macro`·`bankLow`·`silt`를 `artifacts/close/{webgpu,webgl}/`에 저장한다. 연속 재생 벤치마크는 기본 예제를 사용하므로 잔디 없는 실험 결과와 구분한다.

### 9.4 다음 작업의 시작점

1. [설계](../guides/architecture/architecture.ko.md), [코어](../guides/architecture/core.ko.md), [기능별 수용 기준과 원자료](../../examples/studio/docs/REALTIME.md)를 읽고 [라우마강 사진](../references/alpine/README.md)과 2절의 두 비교본을 대조한다.
2. [고산 표고](../../packages/engine/src/alpine.ts), [지형](../../packages/engine/src/terrain.ts), [배수](../../packages/engine/src/drainage.ts), [바위](../../packages/engine/src/rocks.ts), [식생](../../packages/engine/src/sward.ts)에서 50m~3km 중경에 영향을 주는 입력을 찾는다. 원본 표고와 수동 편집을 구분한다.
3. [날씨](../../src/three/weather.ts), [계곡 안개](../../src/three/valley-fog.ts), [조명](../../src/three/shading.ts)에서 지형·수면·반사에 일관된 대기 원근감과 구름 그림자가 적용되는지 확인한다.
4. **기준 / 지형만 / 빛만 / 둘 다**의 네 장면을 같은 두 카메라에서 촬영한다. 이는 2절에서 조명 조건만 네 차례 바꾼 실험의 다음 단계다. 어떤 변경이 약점을 줄였는지 기록하고 이동 장면, 320px 축소본, 근접 회귀와 비용을 함께 제출한다.

## 10. 2026-12-18 · 마터호른과 빙하호

[월드 09](../../examples/studio/worlds/09-matterhorn.json) · [검증 기록과 재현 명령](../guides/studies/worlds/matterhorn.ko.md) · [고갯길](../stills/09-matterhorn.jpg) · [물가](../stills/matterhorn-bank.jpg)

새 알프스 월드에서 1·2단계를 함께 시험했다. 먼저 9.2절의 롬스달렌 주간 두 시점을 식생 없이 저장했다. 물가에서는 맞은편 강둑까지 한 번에 드러났고 조망에서는 골짜기 입구와 사면의 밝기가 비슷했다. 마터호른에서는 관찰자가 올라설 때 수로가 열리는지, 하늘에 보이는 구름의 두께로 어느 사면을 그늘에 둘 수 있는지 따로 검사했다.

- **형태**　[물가 A~D](../stills/matterhorn-bank-matrix.jpg)와 [조망 A~D](../stills/matterhorn-overlook-matrix.jpg)에서 시드 6284, 198프레임, 1200×500과 노출을 고정했다. A와 C는 호수의 폭이 잘 보인다. B와 D에는 낮은 곶이 겹치고 조망에서 곶 뒤편의 물이 드러난다. 오른쪽 사면이 그늘에 들어가 수로와 더 잘 구별되는 D를 채택했다. 고도를 올릴 때의 차이는 지형이 더 크게 좌우했다.
- **재질과 빛**　[물가 진단](../stills/matterhorn-bank-checks.jpg)과 [산길 진단](../stills/matterhorn-overlook-checks.jpg)에서 무광 지형, 320px 축소, 휘도와 512px 표면을 비교했다. 무광에서도 두 곶이 남았다. 기본판은 512px 파일 9장을 읽는다. 풀뿌리의 밉 레벨과 저장 방식을 고쳐 [30cm 근접](../stills/matterhorn-grass.jpg)에서 원본 대비 평균 RGB 차이를 14.07에서 5.01로 줄였다.
- **이동**　[같은 30초의 세 경로](../stills/matterhorn-motion.jpg)에서 각 프레임의 자세를 대조했다. 721개 표본의 지면 여유는 최소 1.775m였다. 기존 8.5절의 지질 검사를 같은 옵션으로 다시 실행했을 때는 통과했다. WebGPU의 일부 재방문 화면에서 작은 차이가 간헐적으로 남아 있어 허용치를 바꾸지 않았다.

**다음 질문**　반대편 곶에서 숲과 물의 경계가 너무 곧게 보이는 구간이 있다. 입사광을 고정하고 사면에서 내려오는 너덜과 수위 변화에 따른 작은 퇴적지를 각각 켜 보면, 무광과 320px에서도 만과 곶이 더 자연스럽게 이어질까? 같은 날씨로 산길과 물가를 왕복하면서 확인한다.

## 부록. 2026-12-18에 논의한 기존 172개 기능 전체 목록

아래는 당시 [TODO 원문](../../examples/studio/docs/REALTIME.md)의 ID, 도입 단계, 기술명과 상태를 보존한 목록이다. **확인**은 해당 항목의 수용 기준을 검증한 상태다. **대기**에는 부분 구현과 미검증 항목이 함께 들어간다. 새로 제안한 4절의 기술은 이 집계와 일부 겹치므로 숫자를 더하지 않는다.

### 01. Geometry · 지오메트리 (21)

| ID | 단계 | 기능 | 당시 상태 |
| --- | --- | --- | --- |
| G01 | P4 | Virtualized Geometry | 확인 |
| G02 | P4 | Meshlet / Cluster | 확인 |
| G03 | P4 | Screen Space Error LOD | 확인 |
| G04 | P4 | GPU-Driven Rendering | 확인 |
| G05 | P4 | Indirect Draw | 확인 |
| G06 | P4 | Hi-Z Occlusion Culling | 대기 |
| G07 | P4 | Adaptive Tessellation | 확인 |
| G08 | P5 | Micro Displacement | 확인 |
| G09 | P5 | Geometry Streaming | 확인 |
| G10 | P4 | Seamless LOD Transition | 대기 |
| G11 | P4 | Hierarchical LOD | 확인 |
| G12 | P4 | Cluster DAG | 확인 |
| G13 | P4 | Software Rasterization | 대기 |
| G14 | P4 | Hardware Rasterization | 확인 |
| G15 | P4 | Visibility Buffer | 대기 |
| G16 | P4 | Geometry Compression | 확인 |
| G17 | P4 | GPU에서 직접 수행하는 Cluster DAG 순회 | 확인 |
| G18 | P4 | 압축된 정점과 클러스터의 GPU 직접 스트리밍 | 확인 |
| G19 | P4 | 수백만 삼각형의 고밀도 실사 스캔 자산 적용 | 확인 |
| G20 | P4 | 산악 지형 전체의 가상화 | 확인 |
| G21 | P5 | 마이크로폴리곤과 디스플레이스먼트 | 확인 |

### 02. Terrain · 지형 (12)

| ID | 단계 | 기능 | 당시 상태 |
| --- | --- | --- | --- |
| T01 | P5 | Geometry Clipmap | 대기 |
| T02 | P5 | Virtual Texturing | 대기 |
| T03 | P5 | Runtime Virtual Texture | 대기 |
| T04 | P5 | Hydraulic Erosion | 대기 |
| T05 | P5 | Thermal Erosion | 대기 |
| T06 | P3 | Sediment Deposition | 대기 |
| T07 | P5 | Geological Strata | 대기 |
| T08 | P2 | Terrain Material Blending | 대기 |
| T09 | P2 | Height-Based Blending | 대기 |
| T10 | P7 | Terrain Deformation | 대기 |
| T11 | P3 | Distance Field | 대기 |
| T12 | P2 | Terrain Object Integration | 대기 |

### 03. Material · 재질 (31)

| ID | 단계 | 기능 | 당시 상태 |
| --- | --- | --- | --- |
| M01 | P2 | Physically Based Rendering | 확인 |
| M02 | P2 | GGX BRDF | 확인 |
| M03 | P2 | Image Based Lighting | 대기 |
| M04 | P2 | Layered Material | 대기 |
| M05 | P2 | Detail Normal Mapping | 대기 |
| M06 | P5 | Parallax Occlusion Mapping | 대기 |
| M07 | P2 | Triplanar Mapping | 대기 |
| M08 | P2 | Stochastic Texturing | 대기 |
| M09 | P2 | Specular Anti-Aliasing | 확인 |
| M10 | P7 | Subsurface Scattering | 대기 |
| M11 | P3 | Dynamic Wetness | 대기 |
| M12 | P5 | Material Weathering | 대기 |
| M13 | P5 | Procedural Decals | 대기 |
| M14 | P2 | Material Graph | 대기 |
| M15 | P2 | PBR Source Data | 대기 |
| M16 | P2 | Layered Material Compiler | 대기 |
| M17 | P2 | Macro Variation | 대기 |
| M18 | P2 | Reoriented Normal Mapping (RNM) | 대기 |
| M19 | P2 | Procedural Material Masks | 대기 |
| M20 | P2 | Curvature Mask | 대기 |
| M21 | P3 | Sediment Map | 대기 |
| M22 | P2 | Texture Arrays | 대기 |
| M23 | P2 | Mesh-Terrain Blending / Rock & Terrain Blending | 대기 |
| M24 | P2 | Material Editor | 대기 |
| M25 | P2 | Procedural Noise Library | 대기 |
| M26 | P2 | 4K–8K PBR 텍스처 | 대기 |
| M27 | P2 | 지표 Micro Displacement와 실제 입체 자갈 | 대기 |
| M28 | P2 | 침식·곡률·퇴적량 기반 재질 분포 | 대기 |
| M29 | P2 | 바위와 지면의 정밀한 경계 혼합 | 대기 |
| M30 | P2 | RNM 기반 다중 스케일 디테일 노멀 | 대기 |
| M31 | P2 | 레이어별 실시간 머티리얼 에디터 | 대기 |

### 04. Global Illumination · 전역 조명 (11)

| ID | 단계 | 기능 | 당시 상태 |
| --- | --- | --- | --- |
| I01 | P6 | Dynamic Global Illumination | 대기 |
| I02 | P6 | Diffuse Global Illumination | 대기 |
| I03 | P6 | Screen Space GI | 대기 |
| I04 | P6 | DDGI | 대기 |
| I05 | P6 | Radiance Cache | 대기 |
| I06 | P6 | Light Probe Volume | 대기 |
| I07 | P6 | Multi-Bounce Lighting | 대기 |
| I08 | P2 | Bent Normal | 대기 |
| I09 | P2 | Sky Occlusion | 대기 |
| I10 | P6 | Dynamic Skylight | 대기 |
| I11 | P6 | Lighting Denoiser | 대기 |

### 05. Shadow & Contact · 그림자와 접촉 (11)

| ID | 단계 | 기능 | 당시 상태 |
| --- | --- | --- | --- |
| S01 | P6 | Cascaded Shadow Maps | 대기 |
| S02 | P6 | Virtual Shadow Maps | 대기 |
| S03 | P6 | Shadow Cache | 대기 |
| S04 | P2 | Contact Shadows | 대기 |
| S05 | P6 | PCSS | 대기 |
| S06 | P2 | GTAO | 대기 |
| S07 | P2 | Multi-Bounce AO | 대기 |
| S08 | P6 | Distance Field AO | 대기 |
| S09 | P2 | Micro Shadowing | 대기 |
| S10 | P7 | Cloud Shadows | 대기 |
| S11 | P7 | Translucent Shadows | 대기 |

### 06. Water · 강과 물 (16)

| ID | 단계 | 기능 | 당시 상태 |
| --- | --- | --- | --- |
| W01 | P3 | Scene Depth Sampling | 확인 |
| W02 | P3 | Physical Water Absorption | 확인 |
| W03 | P3 | Water Scattering | 대기 |
| W04 | P3 | Screen Space Refraction | 확인 |
| W05 | P3 | Fresnel Reflection | 확인 |
| W06 | P3 | Flow Map | 확인 |
| W07 | P3 | Shallow Water Simulation | 대기 |
| W08 | P3 | Wave Displacement | 대기 |
| W09 | P3 | Obstacle Interaction | 확인 |
| W10 | P3 | Shoreline Blending | 확인 |
| W11 | P3 | Dynamic Foam | 대기 |
| W12 | P3 | Shoreline Wetness | 대기 |
| W13 | P7 | Caustics | 대기 |
| W14 | P7 | Sediment Transport | 대기 |
| W15 | P7 | Ripple Simulation | 대기 |
| W16 | P7 | Waterfall & Spray | 대기 |

### 07. Reflection · 반사 (8)

| ID | 단계 | 기능 | 당시 상태 |
| --- | --- | --- | --- |
| R01 | P6 | Screen Space Reflection | 대기 |
| R02 | P6 | Hierarchical SSR | 대기 |
| R03 | P3 | Planar Reflection | 대기 |
| R04 | P6 | Reflection Probe | 대기 |
| R05 | P6 | Rough Reflection | 대기 |
| R06 | P6 | Temporal Reflection | 대기 |
| R07 | P6 | Hybrid Reflection | 대기 |
| R08 | P6 | Specular Occlusion | 대기 |

### 08. Vegetation · 식생과 자연환경 (12)

| ID | 단계 | 기능 | 당시 상태 |
| --- | --- | --- | --- |
| V01 | P5 | GPU Procedural Placement | 대기 |
| V02 | P5 | Biome System | 대기 |
| V03 | P5 | Ecological Distribution | 대기 |
| V04 | P5 | Hierarchical Scattering | 대기 |
| V05 | P5 | Ground Cover | 대기 |
| V06 | P2 | Procedural Moss | 대기 |
| V07 | P4 | Vegetation LOD | 대기 |
| V08 | P5 | Impostor Rendering | 대기 |
| V09 | P7 | Wind Simulation | 대기 |
| V10 | P7 | Foliage Translucency | 대기 |
| V11 | P7 | Vegetation Interaction | 대기 |
| V12 | P7 | Seasonal Variation | 대기 |

### 09. Atmosphere · 대기와 날씨 (12)

| ID | 단계 | 기능 | 당시 상태 |
| --- | --- | --- | --- |
| A01 | P7 | Atmospheric Scattering | 대기 |
| A02 | P7 | Rayleigh Scattering | 대기 |
| A03 | P7 | Mie Scattering | 대기 |
| A04 | P7 | Volumetric Fog | 대기 |
| A05 | P7 | Volumetric Clouds | 대기 |
| A06 | P7 | Multiple Scattering | 대기 |
| A07 | P7 | Volumetric Lighting | 대기 |
| A08 | P7 | Local Fog Volume | 대기 |
| A09 | P7 | Weather Front | 대기 |
| A10 | P7 | Dynamic Rain | 대기 |
| A11 | P7 | Snow Accumulation | 대기 |
| A12 | P7 | Wind Field | 대기 |

### 10. Temporal Rendering · 시간축 렌더링 (10)

| ID | 단계 | 기능 | 당시 상태 |
| --- | --- | --- | --- |
| H01 | P1 | Motion Vector | 대기 |
| H02 | P1 | Temporal Anti-Aliasing | 대기 |
| H03 | P8 | Temporal Super Resolution | 대기 |
| H04 | P1 | Temporal Reprojection | 대기 |
| H05 | P1 | History Rejection | 대기 |
| H06 | P1 | Disocclusion Detection | 대기 |
| H07 | P1 | Reactive Mask | 대기 |
| H08 | P6 | Temporal Denoising | 대기 |
| H09 | P8 | Dynamic Resolution | 대기 |
| H10 | P1 | Jittered Sampling | 대기 |

### 11. Camera & Post Processing · 카메라와 후처리 (11)

| ID | 단계 | 기능 | 당시 상태 |
| --- | --- | --- | --- |
| C01 | P0 | HDR Pipeline | 확인 |
| C02 | P8 | Physical Camera | 대기 |
| C03 | P8 | Auto Exposure | 대기 |
| C04 | P8 | Local Exposure | 대기 |
| C05 | P8 | Filmic Tone Mapping | 대기 |
| C06 | P8 | Color Grading LUT | 대기 |
| C07 | P8 | Cinematic Depth of Field | 대기 |
| C08 | P8 | Motion Blur | 대기 |
| C09 | P8 | Physically Based Bloom | 대기 |
| C10 | P8 | Lens Effects | 대기 |
| C11 | P8 | Contrast Adaptive Sharpening | 대기 |

### 12. Rendering Architecture · 엔진 기반 (17)

| ID | 단계 | 기능 | 당시 상태 |
| --- | --- | --- | --- |
| E01 | P0 | Render Graph | 확인 |
| E02 | P0 | Resource Lifetime Tracking | 확인 |
| E03 | P0 | Transient Resource Pool | 확인 |
| E04 | P0 | G-Buffer / MRT | 확인 |
| E05 | P0 | Depth Pyramid | 확인 |
| E06 | P4 | Compute Pipeline | 대기 |
| E07 | P4 | GPU Scene | 대기 |
| E08 | P4 | Pipeline State Cache | 대기 |
| E09 | P4 | Shader Permutation | 대기 |
| E10 | P4 | Async Shader Compilation | 대기 |
| E11 | P5 | Asset Streaming | 대기 |
| E12 | P0 | GPU Memory Budget | 대기 |
| E13 | P0 | Worker-based Generation | 확인 |
| E14 | P0 | GPU Profiling | 확인 |
| E15 | P0 | Render Debug Views | 확인 |
| E16 | P8 | Quality Scalability | 대기 |
| E17 | P0 | Visual Regression Testing | 확인 |

## 2026-12-18 · 마터호른의 근거리 잔디 군락

[전후 캡처와 측정](../guides/studies/worlds/matterhorn.ko.md#호숫가의-잔디-군락)에서 지면 위 30cm와 72cm를 비교했다. 월드 09의 `grassColonies`가 근거리 포기의 배치와 성장 형태를 제어한다. 렌더 패스에서 끄면 기존 배치로 돌아간다. 100타일 시험 지형에서 뿌리 후보가 31.8% 늘었고 WebGPU 60개 시점의 평균 제출 삼각형 수는 5.5% 늘었다. 다음 비교에서는 역광과 횡이동에서 가는 잎의 반짝임을 줄이면서 군락 외곽의 윤곽을 얼마나 남길 수 있는지 확인한다.

## 2026-12-18 · 마터호른 잎의 형태와 투과광

[네 단계 비교와 재현 명령](../guides/studies/worlds/matterhorn.ko.md#잎의-접힘과-군락-안의-빛)에 잎의 접힘, 군락 안의 투과광, 마른 잎과 쓰러진 잎을 각각 추가한 결과를 남겼다. 지면 위 22cm의 역광에서 군락 상단과 뿌리의 밝기가 갈리고 30cm에서는 이끼 위의 마른 잎이 드러난다. 동일한 거리별 메시 선택을 적용한 WebGPU 60개 표본에서 GPU 완료 대기 시간 중앙값이 27.7ms에서 28.2ms로 늘었다. 38cm 높이의 96프레임 이동에서 큰 화면 단절은 없었다. 다음에는 바람을 고정한 느린 횡이동으로 얇은 윤곽의 반짝임을 분리하고, 화면에서 크게 보이는 잎에만 곡면 분할을 더할 때의 비용을 비교한다.

## 2026-12-18 · 마터호른 고갯길 실사 암반

[두 스캔의 배치, 거리별 화질과 성능](../guides/studies/worlds/matterhorn-rocks.ko.md)을 별도 프리셋에 기록했다. `npm --prefix examples/studio run play:matterhorn-rocks`로 시작해 `B`로 시점, `K`로 렌더링 방식을 바꾼다. 283만 면 중 30cm에서는 약 18만 면, 10m에서는 약 42만 면, 200m에서는 약 8만 5천 면을 그렸다. 일반 메시와 비교한 형상 버퍼는 43% 줄었고, M1 Max의 720p 재생 속도는 20.88fps에서 21.40fps로 바뀌었다. 원격 배포와 기존 산책 경로는 유지했다.

다음 질문은 고갯길에서 암반을 빼도 40.15ms가 드는 이유다. 같은 경로의 수면 반사 해상도와 식생 밀도를 따로 바꿔, 호수 윤곽과 잎의 반짝임을 유지하며 줄일 수 있는 시간을 재야 한다. 외부 배포 전에는 1천 회가 넘는 짧은 범위 요청을 실제 지연 조건에서 비교할 필요가 있다.

## 2026-12-18 · Brimvík 해식 협곡

[해변과 전경 비교, 진단 렌더, 이동 경로](../guides/studies/worlds/brimvik.ko.md)를 남겼다. 가상의 화산 해안에 Quixel 스캔 8종을 사용했다. 바위와 직사광을 따로 비교한 결과 아치와 해식 기둥의 겹침, 역광의 수면 반사를 함께 둔 구성을 채택했다. 무채색 상공 화면에서 보인 줄무늬는 그림자 수광면 보정으로 줄였다. 실기에서는 자갈 버퍼의 중복 전송을 줄이고 같은 스캔을 공유하는 인스턴스의 클러스터를 두 카메라에 대해 판정한다.

다음 질문은 카메라 경로가 반복되는 순간에도 수면 위상이 자연스럽게 이어지는지, 수면에 바짝 붙은 시점에서 포말의 반복이 얼마나 남는지다.
