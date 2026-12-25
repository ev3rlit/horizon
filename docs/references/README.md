# 지형 관찰 노트

**실제 풍경의 모양과 빛을 지형 생성 및 셰이딩의 비교 기준으로 사용합니다.** [공식 게임 소개 화면](https://store.steampowered.com/app/1850570/DEATH_STRANDING_DIRECTORS_CUT/)에서 저지대의 검은 암반, 낮은 풀의 밝은 윤곽, 구름이 가리는 원경과 가까운 카메라의 대비를 관찰했습니다. 게임의 장면이나 에셋은 프로젝트에 넣지 않았습니다.

[사진 목록](terrain.json)은 Wikimedia Commons에서 2026년 12월 12일에 확인한 CC BY 또는 CC BY-SA 사진 156장입니다. 572개의 메타데이터 후보 중 구도, 종횡비, 주제 분포로 추린 355장을 보고 주제별 12장씩 선택했습니다. 아이슬란드와 페로 제도를 중심으로 뉴질랜드와 알래스카의 하천, 영국의 이끼 바위 등 지형별 비교 대상도 포함합니다. 산과 바위, 식생을 촬영한 사진의 저작권과 사용 조건은 개별 항목을 따릅니다.

[사진으로 구도 찾기](../guides/world/finder.ko.md)에서는 156장 각각에 대해 가까운 구도의 월드와 북마크를 고를 수 있습니다. 개인 사진은 기기 안에서만 열고 선택한 시점만 저장합니다.

[능선 맞추기](../guides/world/ridge.ko.md)에는 SHORE-02, SHORE-01, GRASS-09에서 직접 측정한 [표시점](../../examples/studio/scripts/ridge/guides.json)을 넣었습니다. 각 사진의 [저자와 라이선스](terrain.json)는 그대로 유지합니다. 화면에서 잘라 보인 부분, 표시점과 윤곽선을 겹친 예시는 같은 조건을 적용합니다. 원본 파일과 편집용 좌표는 분리해 둡니다.

## 자료집 만들기

Studio 뷰포트의 **참고 사진**에서 13개 주제와 각 12장을 살펴보세요. 위치 교환과 확대를 지원하며 ⓘ 버튼에 관찰 지침과 사진별 출처가 있습니다. 닫으려면 Esc를 누릅니다. 사진은 [Studio의 오프라인 자료](../../examples/studio/assets/references)로 보관합니다. Player와 렌더러에서는 사진을 읽지 않습니다. 자료집을 따로 보려면 아래 명령을 사용하세요.

~~~sh
npm --prefix examples/studio run atlas
npx playwright install chromium
npm --prefix examples/studio run test:atlas
~~~

- `artifacts/everlight-terrain-atlas.ko.html`은 사진이 내장된 단일 HTML입니다. 다운로드한 뒤 브라우저에서 열면 인터넷 연결 없이 검색, 사진 확대, 두 장 비교와 개별 JPEG 저장을 할 수 있습니다.
- `artifacts/terrain-atlas/index.html`은 같은 폴더의 `photos/`를 씁니다. `CREDITS.txt`가 출처 목록입니다. 원격 복구가 필요할 때만 `npm --prefix examples/studio run atlas -- --fetch`를 실행합니다. 파일을 다시 받아도 원본 폴더의 자료를 바꾸지 않습니다.
- Wikimedia Commons에서 받은 폭 960px JPEG 파일을 수정하지 않고 담았습니다. 그리드에서 화면에 맞춰 보이는 사진은 클릭해서 전체 구도를 봅니다. 파일명과 저자, 요청된 출처 표기, 라이선스 이름과 링크, 원본 페이지와 섬네일 주소, SHA-256을 보관합니다. 사진을 다른 곳에 넣을 때에는 개별 저자와 라이선스, 출처를 유지하고 변경 여부를 표시하세요. BY-SA 사진을 각색하면 해당 동일조건변경허락 조항도 확인하세요.
- 파일 해시가 바뀌면 내려받기를 중단합니다. 같은 URL에서 다른 파일을 받는 경우의 출처와 사용 권한을 자동으로 가정하지 않습니다. [오프라인 테스트](../../examples/studio/tests/atlas.mjs)는 156장 디코딩과 네트워크 요청 부재, 주제 이동·검색·비교 및 출처 링크를 검사합니다.

## 먼저 비교할 사진

| 식별자 | 관찰할 점 | 적용할 실험 |
|---|---|---|
| LAVA-01와 GROUND-01 | 큰 덩어리의 윗면은 둥글어지고 깨진 모서리는 어둡습니다. | 경사와 미세 높이 차이에 따른 이끼 피복 |
| RIVER-01와 RIVER-08 | 하도가 갈라지고 다시 만나는 구간의 폭과 사주 모양이 다릅니다. | 표고에서 완만한 저지대를 분리하고 여러 크기로 얕은 골 만들기 |
| RIDGE-01와 MASS-01 | 수직의 거칠기와 큰 윤곽의 수평성이 함께 있습니다. | 실제 표고를 낮은 주파수의 밑그림으로 사용하고 급경사에서 암반 비율 조정 |
| MIST-01와 GLACIER-01 | 가까운 산은 어둡고 구름 아랫면을 통과한 먼 산은 대비가 낮습니다. | 햇빛의 직접광과 하늘의 간접광 분리, 고도별 안개 |
| GRASS-01와 SHORE-01 | 초지는 균일한 녹색보다 작은 밝은 점과 어두운 빈 곳이 눈에 띕니다. | 식생의 군락과 물가의 젖은 모래 분리 |

각 항목의 ‘엔진 실험’은 확인할 가설입니다. 사진의 모든 자연 현상을 구현했다는 뜻은 아닙니다. 원작자와 Wikimedia의 공식 후원은 받지 않았습니다.

## 사진에서 월드 편집으로

1. `npm run dev -- --world=03-krossa.json --gate`로 Studio를 시작합니다. **참고 사진**의 **사진과 연결한 시점**에서 `braids`를 고르면 480프레임의 시점과 RIVER-01이 함께 열립니다.
2. 카메라를 옮긴 뒤 다른 사진을 고르고 **시점 저장**을 누릅니다. 북마크의 `reference`에는 `river-08` 같은 식별자만 들어갑니다. 사진의 위치와 화각을 측량해 맞춘 것은 아닙니다. 월드와 함께 사진의 저자나 사용 조건을 바꿀 수 없습니다.
3. **⌘S** 또는 **Ctrl+S**로 저장합니다. 새 문서를 연 후 북마크를 선택하면 참고 사진도 돌아옵니다. Player에서는 대응하는 카메라만 복원합니다.

### 지형 관찰실

```sh
npm --prefix examples/studio run study
npm --prefix examples/studio run test:study
```

[관찰 항목](../../examples/studio/scripts/studies.mjs) 하나당 월드의 한 항목만 다르게 만든 두 문서를 [같은 런타임](../../examples/studio/tests/study.mjs)에서 렌더링합니다. 개발용 Chromium과 GPU가 필요합니다. 독립된 소프트웨어 검사에서는 `SOFTWARE_GPU=1 GL=1 npm --prefix examples/studio run study`를 사용합니다. 결과는 `artifacts/study/everlight-terrain-study.ko.html`입니다. 인터넷 없이 브라우저에서 열어 좌우로 끌거나 **A**, **D**, **B**로 비교합니다.

| 키 | 비교 조건 | 참고 사진 | 고정한 시점 |
|---|---|---|---|
| 1 | 이끼 피복 | LAVA-01 | Krossá #0 |
| 2 | 부유물 소멸 계수 | RIVER-08 | Krossá #492 |
| 3 | 낮은 안개의 소멸 계수 | MIST-02 | Krossá #720 |
| 4 | 초지 생성기 목록 | SHORE-02 | Stokksnes #0 |
| 5 | 평면 반사 | SHORE-08 | Stokksnes #300 |
| 6 | 광물색의 강도 | FOLD-08 | Landmannalaugar #156 |
| 7 | 지형에 따른 잔설 | FOLD-11 | Landmannalaugar `shelter` #181 |
| 8 | 얕은 물의 전이 깊이 | SHORE-07 | Stokksnes #0 |

엔진 화면은 1,440×600 PNG 두 장입니다. **Z**를 누르면 각 주제에서 차이를 관찰하기 좋은 구역을 4배로 확대합니다. 원하는 지점을 두 번 눌러도 됩니다. 양쪽에 같은 확대를 적용한 뒤 분할선을 따로 그립니다. 확대는 화면을 잘라 보는 기능입니다. 원본의 세부 정보나 저장하는 월드의 화각은 그대로입니다.

각 장의 **월드** 버튼으로 내려받은 JSON을 빌드한 프로젝트에 두고 표시된 Player 명령으로 열어 보세요. 빌드가 끝난 독립 앱에서는 같은 실행 인자를 사용할 수 있습니다. 여덟 쌍의 월드와 PNG, 사진을 묶을 때 SHA-256을 확인합니다. [오프라인 검사](../../examples/studio/tests/study-page.mjs)는 네트워크를 차단하고 16개 문서를 다운로드해 원본과 대조한 뒤 스키마로 검증합니다. [지형 실습](../guides/world/terrain.ko.md)에서 각 효과의 구현과 한계를 살펴볼 수 있습니다.

### 재질에 색 적용하기

Studio에서 스포이트를 누르고 이끼나 광물층을 고릅니다. **기존 밝기 유지**와 혼합량을 조절한 뒤 **색 적용**을 누릅니다. 선택한 부분을 최대 11×11픽셀 크기로 읽어 선형 RGB에서 평균합니다. [색 추출 실습](../guides/world/pigments.ko.md)에서 노출이 다른 두 사진을 다룰 때의 한계와 색을 저장하는 필드를 확인할 수 있습니다.

### 촬영 지점에 사진 연결하기

[로케이션 북](../guides/world/scouting.ko.md#사진과-촬영-지점을-묶기)에는 지도와 렌더를 나란히 놓고 156장 중 한 장을 골라 해당 구도에 연결하는 기능이 있습니다. 예를 들어 Krossá의 `vista-1`을 선택하고 안개 사진 MIST-01을 연결해 월드 JSON을 저장해 보세요. Studio에서 그 북마크를 열면 지정한 사진으로 돌아갑니다. 원본 사진이나 저작자 정보는 변경하지 않습니다.

![로케이션 북에서 실사 사진과 실제 지형 렌더를 대조하는 화면](../stills/location-pair.jpg)

### 사진 두 장으로 새로운 장소 만들기

[이끼밭과 습지](../guides/world/photo-worlds.ko.md)는 LAVA-01과 GRASS-01을 각각 첫 북마크에 연결했습니다. 두 월드에서 다른 날짜의 빛을 가정하고 24초 동안 움직이는 카메라를 배치했습니다. [이끼밭 JSON](worlds/rainline.json)과 [습지 JSON](worlds/cottongrass.json)은 내장 목록에 추가하거나 엔진을 빌드할 필요 없이 `--open`으로 열 수 있습니다. Studio의 **참고 사진**에서 사진을 바꾸고 **시점 저장**으로 세 위치에 자신만의 네 번째 시점을 추가해 보세요.

### 낮은 곳부터 설산까지 사진을 따라가기

[눈높이 경로](../guides/world/ground.ko.md)는 8초 동안 이동하며 출발, 중간, 도착에 원하는 사진을 배치합니다. `--photos=lava-02,ground-07,lava-09`로 세 장을 고른 뒤 Studio에서 북마크마다 참고 사진을 열어 보세요. 처음과 끝에서는 암석 틈과 윗면에서 이끼가 차지하는 면적을, 중간에서는 어두운 바위와 밝은 먼 산의 대비를 관찰할 수 있습니다.

[설산 횡단](../guides/world/crossing.ko.md)에서는 일곱 개의 북마크로 강둑에서 설면까지의 변화를 봅니다. 오프라인 비교 화면에서 사진의 시각을 누르면 그 사진에 연결한 엔진 지점으로 이동합니다. 실제 사진의 지리 좌표를 카메라 위치로 사용하지는 않습니다.

### 문서에 보이는 사진

위 비교 화면과 [Studio 화면](../../examples/studio/docs/GUIDE.md#첫-촬영), [스포이트 실습](../guides/world/pigments.ko.md)에 보이는 사진은 Wikimedia Commons에서 가져왔습니다. 크게 보이는 사진은 LAVA-01입니다. 아래는 Studio의 작은 미리보기를 왼쪽부터 나열한 목록입니다. 화면 크기에 맞게 축소하고 일부 미리보기는 가장자리를 잘라 표시했습니다. 스포이트 화면에는 선택 위치를 나타내는 원이 겹쳐 있습니다. [사진 파일](../../examples/studio/assets/references)은 내려받은 960px JPEG를 그대로 유지했습니다.

| ID | 저자 | 원본 페이지 | 라이선스 |
|---|---|---|---|
| LAVA-11 | Luís Ascenso | [Moss](https://commons.wikimedia.org/wiki/File:Moss_%28181725007%29.jpeg) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) |
| LAVA-12 | LBM1948 | [Islandia 1981, panorámica 08](https://commons.wikimedia.org/wiki/File:Islandia_1981,_panor%C3%A1mica_08.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| LAVA-01 | Gretar Skulason | [Moss And Lava](https://commons.wikimedia.org/wiki/File:Moss_And_Lava_%2865167665%29.jpeg) | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) |
| LAVA-02 | Onioram | [Eldhraun 2](https://commons.wikimedia.org/wiki/File:Eldhraun_2.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| LAVA-03 | Olga Ernst | [Moss covered lava field Svínahraun](https://commons.wikimedia.org/wiki/File:Moss_covered_lava_field_Sv%C3%ADnahraun_%28Iceland%29.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
