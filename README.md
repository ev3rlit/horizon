# Astra Engine · v0.3.0

저지대의 바위에서 수십 km 너머의 능선과 거대 구조물까지, 한 공간에서 탐색하고 촬영하는 데스크톱 그래픽스 엔진입니다. **한 실행 파일에서 월드 JSON을 교체**합니다. Studio와 Player, PNG 캡처가 같은 시간 평가기와 카메라, 생성기, 렌더러를 사용합니다.

[최초 명세](Astra-Engine-Kickoff.ko.md) · [실행](#실행) · [사막 TA 실습](docs/desert.ko.md) · [건조 산지 실습](docs/mountains.ko.md) · [사암 절벽과 조명](docs/desert-lighting.ko.md) · [산악 월드와 메가스캔](docs/highland-scans.ko.md) · [산맥 생성 논문과 실측](docs/mountain-research.ko.md) · [지형 실습](docs/fieldkit.ko.md) · [지형 생성](docs/terrain.ko.md) · [참고 사진](docs/references/README.md) · [월드 제작](docs/worlds.ko.md) · [렌더링 수학과 구조](docs/architecture.ko.md) · [50km 정밀도 실험](docs/precision.ko.md) · [독립 코어](docs/core.ko.md) · [산맥 검증과 성능](docs/range-performance.ko.md) · [v0.2.0 검증](docs/release.ko.md) · [실험 기록](docs/terrain-verification.ko.md) · [의존성](docs/dependencies.ko.md)

## 산맥의 표면

![스카이의 풀이 덮인 산등성이 앞에 절리가 드러난 현무암 절벽이 솟아 있다](docs/stills/06-outcrop-live.jpg)

[일곱 산악 월드](docs/highland-scans.ko.md)의 산세와 촬영 경로를 유지하면서 암벽과 너덜, 강가의 젖은 자갈, 검은 모래, 이끼와 눈을 추가했습니다. 스캔을 설치한 뒤 `npm run dev:highlands`로 스카이의 **초원의 현무암 절벽**을 엽니다. **I → 환경 → 렌더 패스 → Quixel Megascans**에서 같은 구도로 비교하세요. 사진은 실시간 렌더러에서 저장한 장면입니다.

## 사암 절벽에 비치는 빛

![산기슭의 사암 절벽에 낮은 햇빛이 스며들고 전경의 낙석이 긴 그림자를 드리운다](docs/stills/09-scarp-path.jpg)

[사막 조명과 퀵셀 작업 안내](docs/desert-lighting.ko.md)에서 가져오기와 검증 방법을 확인하세요. 보유한 자료 10종을 변환한 뒤 `npm run dev:cliffs`로 이 시점을 엽니다. **I → 환경 → 조명**에서 직사광과 하늘광, 지면 반사광을 따로 조정할 수 있습니다. 위 장면은 하드웨어 WebGPU에서 확산 반사 2회로 저장한 이미지입니다. 스캔 파일이 없는 설치에서는 기본 재질과 절차적 바위를 사용합니다.

## 블랙마운틴 · 암릉에서 마른 선상지까지

![낮은 햇빛 아래 너덜 사면의 바위와 넓은 퇴적면 너머로 겹친 블랙마운틴](docs/stills/09-black-mountains.jpg)

[블랙마운틴](worlds/09-black-mountains.json)은 미국 데스밸리의 표고를 바탕으로 산줄기와 물길을 함께 옮깁니다. **생성 → 다음 시드 생성**으로 지형과 촬영 높이를 다시 맞추고, **실측 기복**으로 원래 산세를 확인하세요. **환경 → 사막 지표 → 산지 진단**에서 재질을 끄거나 암석·자갈·모래·마른땅의 분포와 퇴적을 따로 볼 수 있습니다.

```bash
npm ci
npm run dev:mountains
```

[산맥을 만드는 순서와 대조 실험](docs/mountains.ko.md) · [논문·현장 연구 24건](docs/mountain-research.ko.md) · [Zotero용 서지](docs/references/mountains.bib) · [원자료와 가공 고지](worlds/relief/NOTICE.txt)

## 모래 등성이와 바위 뒤의 퇴적

![석양을 받는 나미브의 등성이에서 손에 잡힐 듯한 모래결 너머로 겹치는 사구](docs/stills/08-namib.jpg)

[나미브](worlds/08-namib.json)에서는 해가 낮을 때 능선을 따라 물결과 날리는 모래를 봅니다. [와디럼](worlds/07-wadi-rum.json)에서는 사암 앞에서 깎여 나온 모래가 뒤에 쌓인 높이를 측정합니다. **I → 환경 → 사막 지표**에서 모래결과 비산을 조정하고, **모래 마스크**로 실제 지형 변화와 표면의 바람 그늘을 구분하세요.

```bash
npm ci
npm run dev:namib
npm run dev -- --world=07-wadi-rum.json --bookmark=transport --gate
```

[작업 순서와 성능 측정](docs/desert.ko.md) · [16초 촬영 경로](docs/shots/08-namib-wind.json) · [오프라인 비교 뷰어 만들기](docs/desert.ko.md#오프라인-비교와-영상)

## 산맥을 걸어 보는 두 월드

[스카이섬의 초지](worlds/06-skye.json)와 [와디럼의 사암 산맥](worlds/07-wadi-rum.json)은 같은 코드로 재생합니다. 햇빛이 구름 사이로 내려오는 능선과 낮은 해를 따라 열리는 사구를 걸어 보세요.

```bash
npm ci
npm run dev -- --world=06-skye.json --gate
```

Studio 상단에서 `07-wadi-rum.json`을 선택하면 재시작 없이 월드가 바뀝니다. `L`을 누른 뒤 `W/S`로 길을 따라 걸으며 마우스로 주변을 둘러보세요. `Shift+L`로 방향을 바꾸고 `A/D`로 벗어납니다. `M`에서 거리를 직접 고를 수 있습니다. `R`로 돌아와 `Space`를 누르면 34초 카메라 동선을 재생합니다.

### [스카이섬](worlds/06-skye.json) · 능선에 내리는 볕

![습한 초지 사이로 난 길과 햇빛이 드는 안부, 여러 겹의 현무암 벼랑](docs/stills/06-skye.jpg)

### [와디럼](worlds/07-wadi-rum.json) · 모래의 문

![해 질 무렵 사암 협곡과 역광을 받은 사구, 낙석 사이로 파인 모래 길](docs/stills/07-wadi-rum.jpg)

두 그림은 엔진에서 각 월드의 첫 북마크로 찍었습니다. 두 월드는 **균형** 설정으로 가로·세로 75%, 블룸 0을 사용합니다. 작은 바위에는 간략한 형상을 적용했고 구름은 얇은 층으로 계산합니다. `V`로 [이동 중 자동 해상도](docs/range-performance.ko.md)를 켜면 느린 프레임이 이어질 때 미리보기 크기를 낮춥니다. 이동을 멈추면 원래 배율로 돌아옵니다. 월드 파일과 PNG의 설정은 유지됩니다.

눈높이에서 출발해 길 전체를 내려다볼 수 있는 [60초 촬영 경로](docs/camera-extend.ko.md)도 두 개 준비했습니다. Studio에서 [초원](docs/shots/06-skye-lift.json)이나 [사막](docs/shots/07-wadi-rum-lift.json)을 열고 `J`로 816프레임부터 재생해 보세요.

[산맥 제작과 렌더링](docs/ranges.ko.md) · [경로 및 광원 설정](docs/worlds.ko.md) · [상층운 출처](assets/sky/NOTICE.txt)

## 강과 해안, 화산 지형

### [Krossá Highlands](worlds/03-krossa.json) · 0프레임

![이끼 낀 현무암과 사초가 자라는 강둑에서 갈라진 빙하수와 능선을 바라본 구도](docs/stills/03-krossa.jpg)

낮은 강둑에서 출발해 492프레임의 모래톱과 720프레임의 구름 사이로 올라갑니다. `T`를 누르면 카메라가 지면이나 수면 위 1.7m로 내려옵니다. `M`으로 지도를 열고 다른 지점을 찾아가세요.

### [Stokksnes](worlds/04-stokksnes.json) · 0프레임

![검은 사구의 마른 풀, Vestrahorn의 급경사 절벽과 석호](docs/stills/04-stokksnes.jpg)

해안에서 바람에 흔들리는 풀과 모래 물결을 관찰합니다. 300프레임에서는 수평선 위의 산과 석호에 비친 산을 동시에 볼 수 있습니다.

### [Landmannalaugar](worlds/05-landmannalaugar.json) · 156프레임

![갈색과 붉은색의 유문암 사이로 흐르는 안개와 골에 남은 눈](docs/stills/05-landmannalaugar.jpg)

`shelter` 북마크에서 설선을 그대로 둔 채 잔설의 분포를 조절해 보세요. 광물색과 비탈의 결은 지형에 고정되어 있어 카메라가 바뀌어도 같은 자리에 남습니다.

세 지역 모두 **32km × 32km** 안에서 지면을 따라 탐색하고 편집할 수 있습니다. **생성 → 원경 확장 · 80 km**를 켜면 [바깥 산맥과 해안](docs/surround.ko.md)을 포함한 전체 범위가 **80km × 80km**로 넓어집니다. [Copernicus 표고](worlds/relief/NOTICE.txt)에 수로·절개·사구와 작은 요철을 더했습니다. 암석과 토양에는 [Poly Haven의 CC0 표면](assets/tundra/NOTICE.txt)을 가공해 사용합니다. Studio에서 [204장의 현장 사진과 저작자 정보](docs/references/README.md)를 열고 북마크에 연결하거나 [재질색을 추출](docs/pigments.ko.md)할 수 있습니다. Player는 월드 데이터와 시드로 배경과 표면을 그립니다.

[사진으로 구도 찾기](docs/finder.ko.md)에서는 명암과 색이 비슷한 시점을 고릅니다. [능선 맞추기](docs/ridge.ko.md)에서는 사진에 봉우리와 고개를 표시하고, 지형의 실제 윤곽을 따라 렌즈와 방향을 찾습니다. 고른 카메라는 월드 북마크로 저장할 수 있습니다.

[21km 비행](docs/crossing.ko.md)에서는 가까운 언덕 뒤로 보이는 설산까지 카메라가 직접 날아갑니다. [구름 아래에서 층 안으로 넘어갈 때](docs/altitude.ko.md)는 시야 가까운 곳에 적분 표본을 더 배정합니다. 같은 비행을 [원래 지형](docs/references/worlds/crossing.json)과 [촬영용 지형](docs/references/worlds/crossing-detail.json)에서 열 수 있습니다.

<details>
<summary>초기 월드 세 곳과 초대형 건축물 보기</summary>

### [Rime Valley](worlds/00-rime.json) · 0프레임

![전경의 돌밭에서 호수와 안개를 지나 눈 덮인 능선까지](docs/stills/00-rime.jpg)

네 개의 바위 필드에 인스턴스 2,320개를 뿌렸습니다. 건축 생성기를 비워 근접 그림자와 원경의 대기만으로 크기를 비교할 수 있습니다.

### [Boreal Reach](worlds/01-boreal.json) · 240프레임

![높이와 간격이 변하는 교각, 호수에 비친 거대한 고리](docs/stills/01-boreal.jpg)

지름 2.24km인 고리와 고가교, 첨탑을 3,351개 부재로 구성했습니다. 합금, 마감재, 발광부를 기준으로 세 묶음으로 제출합니다.

### [Solace Basin](worlds/02-solace.json) · 192프레임

![건조한 협곡의 석양과 반복되는 첨탑](docs/stills/02-solace.jpg)

같은 포맷으로 수면을 없애고 계단형 암반과 반복 첨탑을 배치한 세 번째 예제입니다. 위 세 장은 엔진에서 2592×1080으로 그린 결과를 문서용으로 축소한 것입니다. 배경, 모델과 표면 무늬는 코드와 월드 데이터에서 생성합니다.

</details>

## 실행

저장소에 접근할 수 있는 계정, Node.js 24와 npm, 그래픽 디스플레이와 WebGPU 또는 WebGL 2가 필요합니다. 처음 설치·실행할 때 npm 패키지와 현재 OS용 Electron 바이너리를 내려받습니다.

```sh
git clone https://github.com/ev3rlit/horizon.git
cd horizon
npm ci
npm run dev -- --world=03-krossa.json --gate
```

위 명령은 Studio에서 Krossá를 열고 첫 구도에서 정지합니다. 인자 없이 `npm run dev`를 쓰면 첫 월드인 Rime Valley가 열립니다. 개발 서버는 127.0.0.1의 5173 포트를 씁니다. 개발 창을 닫은 뒤 `npm run build`를 한 번 실행하면 아래처럼 Studio나 Player에서 원하는 구도를 열 수 있습니다.

```sh
npm run build
npm run player -- --open=./docs/references/worlds/crossing-detail.json --gate
npm start -- --world=04-stokksnes.json --frame=300 --gate
npm run player -- --world=03-krossa.json --frame=492 --gate
npm run player -- --world=05-landmannalaugar.json --bookmark=shelter --gate
npm run player -- --world=01-boreal.json --frame=240 --gate
```

Player는 기본적으로 재생합니다. `--paused`는 첫 프레임에 정지하고 `--frame=240`은 24fps 기준 10초로 이동합니다. `--world`에는 내장 파일명을, `--open`에는 외부 JSON 경로를 줍니다. `--bookmark=view-1`은 저장된 자유 시점을 복원합니다. `--webgl`은 명시적으로 WebGL 2를 선택합니다. 반전 깊이는 지원되는 장치에서 기본값입니다. 비교할 때는 `--standard-depth`를 사용합니다.

### 독립 실행 폴더 만들기

```sh
npm run package:desktop
npm run test:desktop
```

현재 OS와 CPU용 Electron, ASAR, 라이선스 파일이 `artifacts/`에 들어갑니다. `artifacts/desktop.json`에 실제 실행 경로가 기록됩니다. 폴더 전체를 유지하세요. ASAR 파일만으로는 Electron이 필요합니다.

| 호스트 | 실행 대상 |
|---|---|
| macOS Apple Silicon | `artifacts/astra-engine-0.3.0-darwin-arm64/Astra Engine.app` |
| Windows x64 | `artifacts/astra-engine-0.3.0-win32-x64/AstraEngine.exe` |
| Linux x64 | `artifacts/astra-engine-0.3.0-linux-x64/astra-engine` |

Linux x64에서 독립 실행 파일을 검증했습니다. macOS의 로컬 임시 서명과 Windows 실행, 실기 GPU 성능 검증은 남아 있습니다. 공개 배포·공증용 빌드는 포함하지 않습니다.

### GPU 없는 Linux 개발 환경

X 서버가 있어야 합니다. 일반 실행에서 쓸 수 있는 어댑터가 없다면 `npm run dev:software`, `npm run start:software` 또는 독립 실행 파일의 `--software`를 사용하세요. 이 선택은 ANGLE의 SwiftShader를 사용합니다. Electron의 렌더러 샌드박스와 context isolation은 유지하고 Node 통합을 끕니다. 실기 30fps를 판단할 때 소프트웨어 수치를 사용하지 않습니다. 개발용 Chromium을 설치한 뒤 `npm run verify:software`로 데스크톱과 브라우저의 회귀 검사를 함께 실행할 수 있습니다.

## 첫 촬영

![참고 사진을 띄우고 강둑의 지형을 살펴보는 Studio](docs/stills/field.jpg)

패널의 사진은 Gretar Skulason의 *Moss And Lava*입니다. [사진과 미리보기의 저자·라이선스](docs/references/README.md#문서에-보이는-사진)

강둑에서 **참고 사진**을 열고 `braids`로 이동합니다. 참고할 사진을 고른 뒤 **T**와 마우스로 눈높이, 화각과 시선을 정합니다. **시점 저장**을 누르면 해당 사진과 카메라가 북마크로 연결됩니다. **Esc**로 패널을 닫고 **⌘S** 또는 **Ctrl+S**로 JSON을 저장합니다. 태양이나 안개를 바꿔도 북마크의 시점이 유지됩니다. **F**로 경로에 돌아갈 수 있습니다.

### 사진과 비슷한 구도 찾기

[사진으로 구도 찾기](docs/finder.ko.md)는 156장의 현장 사진이나 직접 연 사진에서 출발합니다. 110개 시점의 명암 배치와 색을 비교하고, 고른 구도를 `finder` 북마크로 저장합니다. 촬영자가 본 장소와 엔진에서 찾은 구도가 얼마나 비슷한지 두 화면을 겹쳐 확인해 보세요.

![왼쪽 해안 사진의 절벽과 오른쪽 Stokksnes 전망](docs/stills/finder-vista.jpg)

위 결과를 [저장한 월드](docs/references/worlds/finder/shore-05.json)로 바로 열 수 있습니다. 빌드 후 다음 명령을 실행하고 **참고 사진**을 누릅니다.

```sh
npm start -- --open=./docs/references/worlds/finder/shore-05.json --bookmark=finder --gate
```

### 현장 사진에서 색을 가져오기

Krossá의 **참고 사진**에서 스포이트를 누릅니다. LAVA-01의 녹색 이끼 사이에 보이는 붉은 식생을 클릭하세요. **이끼 밝은 부분**과 **기존 밝기 유지**를 선택하고 혼합량을 조정한 다음 **색 적용**을 누릅니다. 화면에서 실제로 달라진 부분을 찾으려면 실행 취소와 다시 실행을 번갈아 누르세요. [색 추출 실습](docs/pigments.ko.md)에서 색과 빛을 어떻게 다뤘는지 살펴볼 수 있습니다.

### 같은 지형에서 다른 빛 찾기

| [비구름 아래 이끼밭](docs/references/worlds/rainline.json) | [황새풀 습지](docs/references/worlds/cottongrass.json) |
|---|---|
| ![이끼 낀 돌과 능선을 가로지르는 구름 그림자](docs/stills/rainline.jpg) | ![강줄기와 흰 꽃에 닿는 낮은 햇빛](docs/stills/cottongrass.jpg) |

두 파일은 [사진과 대조하며 만든 외부 월드](docs/photo-worlds.ko.md)입니다. 같은 Krossá 표고에서 바위와 꽃의 크기, 군락과 햇빛을 바꿨습니다. 위에서 빌드한 앱에 파일을 하나씩 열어 보세요. **Space**로 재생합니다.

```sh
npm start -- --open=./docs/references/worlds/rainline.json --bookmark=field --gate
npm run player -- --open=./docs/references/worlds/cottongrass.json --bookmark=field --gate
```

`node examples/cloud-light.mjs worlds/03-krossa.json`은 첫 북마크에서 구름 사이로 가까운 지표에 빛이 드는 태양 방향을 찾습니다. 방위각과 고도를 Studio에 넣어 지형이 빛을 가리는 곳을 확인하세요.

### 지도에서 새로운 전망 찾기

**M**으로 지도를 연 뒤 이동 높이와 위치를 고릅니다. 다른 촬영 지점도 계속 쓰고 싶으면 **정밀 지점 추가**를 눌러 기존 중심과 최대 8개 지점 사이에 지형 삼각형을 분배합니다. 저장하기 전에 경로와 지표의 간격을 확인하세요.

```sh
npm run scout -- worlds/03-krossa.json valley.json --ceiling=820 --detail
npm run player -- --open=./valley.json --bookmark=vista-1 --gate
```

첫 명령은 지형에서 시야가 열리는 방향을 찾아 새 JSON을 저장합니다. 두 번째 명령은 빌드한 Player로 첫 전망을 엽니다. **B**로 다음 북마크를 둘러보세요. [촬영 지점 찾기](docs/scouting.ko.md)에서 탐색 기준과 실제 높이 오차를 살펴볼 수 있습니다.

```sh
npx playwright install chromium
npm run locations -- --scout --detail --ceiling=820
```

`artifacts/locations/astra-locations.ko.html`에는 세 지형의 렌더 31장과 지도, 원본 월드 및 참고 사진 156장이 들어갑니다. 인터넷 없이 구도와 사진을 비교한 뒤 시점마다 다른 사진을 연결해 새 월드 파일을 저장할 수 있습니다.

![실제 표고 지도와 렌더에서 촬영할 방향을 찾는 로케이션 북](docs/stills/locations.jpg)

### 360°로 둘러보고 구도 가져오기

```sh
npm run panorama -- --size=2048
npm run test:panorama
```

`artifacts/panorama/astra-panorama.ko.html`을 브라우저에서 엽니다. 각 시점에서 드래그로 방향을, 휠로 화각을 조절한 뒤 **C**로 현장 사진을 비교합니다. **S**로 저장한 JSON은 Studio와 Player에서 열 수 있습니다. [파노라마 설명](docs/panorama.ko.md)에 필요한 도구, 장면 선택법, 직접 렌더와의 차이를 정리했습니다.

### 카메라에서 능선까지의 거리 재기

[지형 단면](docs/sections.ko.md)을 열고 **설산 너머의 골짜기 → 가장 먼 점**을 눌러 보세요. 화면 중앙선에서 21.12km 앞의 지형을 가리킵니다. 이미지 위에서 마우스를 위아래로 끌면 중앙선의 다른 지점을 잴 수 있습니다. 단면에서 지점을 고르면 앞산에 가린 곳까지 조사할 수 있습니다.

![카메라에서 설산까지 21km에 걸친 단면과 실제 Player의 한 장면](docs/stills/section-distant.jpg)

`astra-sections.ko.html`은 구도별 월드 24개를 포함하는 오프라인 문서입니다. [지형 실습 폴더](docs/fieldkit.ko.md)를 만든 뒤 [별도로 생성](docs/sections.ko.md#다시-만들기)할 수 있습니다. **엔진에서 열기**를 누르면 월드 JSON과 해당 시점으로 가는 실행 명령이 나옵니다.

### 움직이는 카메라에서 거리 확인하기

[시차 관찰실](docs/motion.ko.md)에서 16초의 카메라 경로를 한 프레임씩 살펴봅니다. 지표에 세 점을 고정한 채 **실제 구도에서의 이동량**과 **카메라 방향과 화각을 고정했을 때의 이동량**을 비교합니다. 첫 강둑 구간에서 눈 위치가 9.26m 변했을 때, 방향과 화각을 고정하면 29m 앞의 지표는 225.70픽셀, 약 5km 밖의 지표는 0.32픽셀 움직였습니다.

```sh
npm run build:core
npm run reel -- --terrain
node scripts/motion.mjs
node tests/motion.mjs
```

Chromium과 FFmpeg의 libx264, ffprobe가 필요합니다. 결과는 `artifacts/motion/astra-motion.ko.html`입니다. 사진과 지형 관찰실, 지도, 파노라마, 시차 관찰실을 한 폴더로 만드는 방법은 [지형 실습](docs/fieldkit.ko.md)에 있습니다.

### 사람 눈높이에서 강둑을 따라 이동하기

[눈높이 경로 생성](docs/ground.ko.md)은 카메라를 원래의 진행 방향을 따라 초속 1.5 m로 이동시키면서 지면의 굴곡에 맞춰 높이를 조절합니다. 가까운 바위나 물가에서 촬영하기 위한 월드를 만듭니다.

```sh
node scripts/rail.mjs worlds/03-krossa.json river-walk.json --shift=14 --photos=lava-02,ground-07,lava-09
npm start -- --open=./river-walk.json --bookmark=middle --gate
```

**참고 사진**에서 `GROUND-07`의 어두운 전경과 그 너머에 겹쳐 보이는 산의 밝기를 비교해 보세요. **F**로 경로에 복귀한 뒤 **J**로 0번에 가서 재생합니다.

### 경로가 정해진 컷을 촬영하기

[촬영용 정밀 지점 선정](docs/fit-terrain.ko.md)은 내가 편집한 카메라 경로에서도 쓸 수 있습니다. 입력 월드와 같은 삼각형 예산에서 화면으로 투영한 지형의 높이 오차를 줄일 배치를 찾습니다. 새 월드로 저장하므로 원래 구도와 자유 탐색용 파일을 유지할 수 있습니다.

```sh
node scripts/fit-terrain.mjs docs/references/worlds/crossing.json flight.json --line
node scripts/sequence.mjs flight.json artifacts/first-shot --end=96 --limit=12
node scripts/sequence.mjs flight.json artifacts/first-shot --end=96 --resume --mp4
```

두 번째 명령은 첫 4초 중 열두 장을 그린 뒤 멈춥니다. 마지막 명령은 저장된 프레임을 검사하고 96장까지 채운 뒤 H.264 영상으로 만듭니다. [시퀀스 출력](docs/sequence.ko.md)에서 고해상도 단일 PNG, 촬영 중단과 복구 방법을 설명합니다.

### 구조물의 크기 바꾸기

![실행 중인 Studio에서 외부 월드의 첨탑 높이와 반복 간격을 수정하는 모습](docs/stills/studio.jpg)

1. Studio 상단 이름을 눌러 월드를 바꿉니다. **G**로 2.40:1 구도를 고정한 뒤 **J**에 240을 입력합니다.
2. 구조물이나 바위를 클릭해 생성기를 선택합니다. 숫자 변경은 Enter 또는 포커스 이동으로 반영합니다. **환경**에서 태양 고도와 안개 밀도를 조정합니다.
3. 마우스를 드래그해 자유 카메라로 탐색합니다. **카메라 → 키 저장**으로 해당 구도를 경로에 넣거나 **B**로 북마크만 남깁니다.
4. **Shift+P**로 2592×1080 기준 PNG를 저장합니다. 창의 버튼과 진단은 캡처에 들어가지 않습니다. 지형과 블룸을 포함한 현재 월드 설정은 유지됩니다.
5. **⌘S** 또는 **Ctrl+S**로 JSON을 저장합니다. 다른 이름으로 저장한 파일도 드래그하거나 아래처럼 열 수 있습니다. [직접 만드는 예제](docs/worlds.ko.md)에서는 새 월드를 빌드 후 추가합니다.

```sh
npm run player -- --open=./edited.json --frame=240 --gate
```

### 단축키

| 입력 | 동작 |
|---|---|
| Space · ←/→ · J · R | 재생과 정지, 프레임 이동, 번호로 이동, 시작점 |
| F · 드래그 · 휠 | 경로와 자유 시점 전환, 시선 회전, 수직 화각 |
| WASD · Q/E · Shift | 전후좌우, 하강과 상승, 4배 가속 |
| T | 지표 추적을 시작하거나 해제합니다. 추적 중 Q/E는 지표와의 간격을 조절합니다. |
| L · Shift+L | 길 따라 걷기 전환, 반대 방향 보기 |
| V | 이동과 재생 중 자동 해상도 전환 |
| Studio M | 지형 지도에서 위치 이동, 경사·삼각형 크기 확인, 세부 중심 변경과 길·암릉 편집 |
| − / + | 속도를 절반 또는 두 배로 변경. 1~4,000m/s |
| G · H · Esc | 2.40:1 구도, 패널 또는 HUD 숨기기, 복귀·닫기 |
| P · Shift+P | 월드에서 설정한 배율과 기준 해상도의 PNG |
| 백틱 | GPU 진단, 내부 크기와 DPR, CPU 제출, GPU 표본, 드로우콜, 삼각형 |
| ⌘O / Ctrl+O | 데스크톱에서 JSON 열기 |
| Studio I · B | 속성 패널, 북마크 추가 |
| Studio ⌘S · ⌘Z · ⌘Shift+Z | 다른 이름으로 저장, 실행 취소, 다시 실행. Windows·Linux는 Ctrl |
| Player 1~9, 0 · N / Shift+N | 목록에서 직접 선택(0은 블랙마운틴), 다음·이전 월드 |
| Player I · B | 진단, 다음 북마크로 이동 |

`--bookmark` 또는 `--frame`으로 시작하면 두 호스트 모두 해당 시점으로 첫 화면을 그리고 정지합니다. 소프트웨어 장치에서 정지한 채 진단을 열면 추가 드로우를 제출하지 않습니다. GPU 타이머가 있으면 다음 카메라 이동이나 재생부터 표본을 수집합니다.

### 산맥 답사 노트 다시 만들기

개발용 Chromium 설치 후 실행하세요. 길 위의 29개 위치에서 양방향을 확인하고 사진과 연결된 37개 시점을 봅니다. 같은 시점을 50%, 75%, 100%로 그려 한 화면에서 비교합니다. 결과는 `artifacts/trailbook/astra-trailbook.ko.html` 한 파일입니다.

```bash
npm run trailbook
npm run test:trailbook
npm run package:desktop
npm run test:trailbook:desktop
```

**해상도 비교**에서 `Z`를 누르고 작은 그림의 위치를 바꿔 보세요. 왼쪽은 선택한 배율, 오른쪽은 100%입니다. `F`로 풍경만 크게 펼칩니다. **이 시점의 월드 저장**은 카메라와 내부 배율을 JSON으로 내보냅니다. 렌즈를 바꾸지 않고 자세히 볼 수 있도록 노트의 확대 상태는 저장하지 않습니다.

실기에서 두 산맥의 렌더 배율을 결정할 때는 `npm run bench:device`를 사용합니다. WebGPU를 지원하는 장치에서 세 가지 배율을 순회하며 33.3 ms 예산을 확인합니다. WebGL 2 비교에는 `npm run bench:device -- --webgl`을 쓰세요. [조건과 해석](docs/range-performance.ko.md)에 실제 GPU가 없는 개발 환경에서 실행할 방법과 측정값을 정리했습니다.

### 개발과 테스트

```sh
npm run check
npm test
npm run sample
npm run world:check -- worlds/01-boreal.json --frame=240
npm run bench:terrain
npm run bench:sampling
npm run test:consumer
npm run verify:desktop
npm run atlas
```

- `npm run verify:desktop`은 순수 로직과 ESM 소비자, 빌드, ASAR, Player, 독립 실행 파일, 저장·재개방과 이미지 비교를 순서대로 실행합니다. 가상 디스플레이의 소프트웨어 검사에는 명시적으로 `SOFTWARE_GPU=1`을 지정합니다.
- `npm run studio`는 개발용 브라우저 호스트입니다. `worlds/*.json`에 파일을 복사하고 이름·시드·지형·생성기를 바꾸면 개발 중 카탈로그에서 열 수 있습니다. 외부에서 직접 연 파일은 다시 열어야 합니다. 소스 JSON과 Studio에서 같은 값을 수정하면 편집기 값을 남기고 충돌한 필드를 알립니다. 원본 다시 읽기와 앱 종료 전에는 저장하세요.
- `npm run world:check -- <파일.json> --frame=240`은 GPU 없이 문서를 읽고 지형과 인스턴스를 생성합니다. 경로가 지형이나 수면에 닿는 시각, 시선이 사라지는 프레임, 지형 밖의 표본을 경고합니다.
- `npm run atlas`로 사진 204장의 검색과 2장 비교를 지원하는 오프라인 자료집을 만듭니다. 개발용 Chromium을 설치한 뒤 `npm run study`를 실행하면 같은 프레임에서 조건 하나씩을 바꾼 여덟 쌍을 그려 `artifacts/study/astra-terrain-study.ko.html`로 저장합니다. `npm run test:study`는 이 문서에서 월드 16개를 다시 꺼내 검증합니다.
- `npm run bench:sampling`은 지형의 분할 방법에 따른 거리별 표면 높이 오차를 비교합니다. `npm run bench:horizon`은 구름의 적분 간격을 바꾸고 산 능선 주위의 색 오차를 잽니다.
- `npm run bench:sites`는 18개 지점에서 지표 높이와 가까운 능선의 투영 오차를 잽니다. `npm run bench:msaa`는 렌더 타깃을 읽어 픽셀 안의 [MSAA 표본 위치](docs/measurements/v0.2.0/pilot/observations.ko.md)를 구합니다.
- `npm run test:sky-views`는 물가의 합성 순서와 반사 유무에 따라 하늘이 변하지 않는지 검사합니다. [구름이 사라진 원인과 해결 과정](docs/sky-views.ko.md)에서 `npm run compare:captures`로 두 렌더링 경로의 차이가 가장 큰 영역을 찾는 방법도 설명합니다.
- `npm run report`는 이전 [v0.1.1의 검증 기록](docs/verification.ko.md)으로 오프라인 문서 `artifacts/astra-engine-0.1.1-lab.ko.html`을 만듭니다.
- `npm run bench:terrain`은 GPU 없이 721개 시점에서 지형 분할 수에 따른 바위의 화면 이동을 잽니다. 일반 미리보기 설정은 바위의 위치를 유지합니다. 격자를 직접 바꾸려면 **생성 → 지형 분할**을 사용하세요.
- `npm run reel -- --terrain`은 새 지형 세 곳의 카메라 검사 MP4를 `artifacts/`에 만듭니다. 1920×800, 24Hz 표본 384장으로 16초 분량입니다. `npm run reel`은 초기 월드 세 곳의 12초 검사입니다. 개발용 Chromium, FFmpeg의 libx264와 ffprobe가 필요합니다. 파일 재생률과 엔진의 실제 FPS는 구분합니다.
- `npm run schema`는 VS Code용 [JSON Schema](docs/world.schema.json)를 재생성합니다. 필드 경계와 기본값은 [Zod](src/engine/world.ts)와 [공통 범위](src/engine/limits.ts)에서 관리합니다.
- `npm run package:core`는 DOM·Three.js·Electron에 의존하지 않는 ESM 코어와 타입 선언, 예제 파일을 tarball로 만듭니다.

### Apple Silicon 실기 검증

arm64 Node에서 설치한 뒤 전원 모드와 디스플레이 조건을 기록하고 실행합니다. 브라우저 검사는 루프백 주소에서 임시 테스트 서버를 엽니다.

```sh
npx playwright install chromium
npm run verify:mac
```

실기 검사는 자동으로 소프트웨어 모드로 변경하지 않습니다. `artifacts/profile/results.json`에 장치, 설정, 초기화, 워밍업 뒤 표본, 구간별 p50과 p95를 남깁니다. Windows와 Linux에서는 `npm run verify:native`를 사용할 수 있습니다. 세부 명령과 실제 수행 결과는 [검증 기록](docs/terrain-verification.ko.md)에 있습니다.

## 현재 경계

- 첫 실기 목표는 Apple Silicon, 내부 1920×800에서 33.3ms입니다. GPU가 없는 Linux의 실행 검증만으로 이 목표나 운영체제 간 픽셀 일치를 보장할 수 없습니다.
- 지형은 유한합니다. 세부 중심은 지도에서 옮길 수 있고 위치에 따라 촘촘함이 달라집니다. 촬영 중 지형 타일을 연속으로 교체하지 않습니다. 물은 한 높이의 평면이며 구름의 빛과 수로의 흐름은 근사합니다. 지표 추적은 바위와 구조물을 피하지 않습니다.
- 플랫폼과 GPU에 따라 WebGL 2로 대체할 수 있습니다. 컴퓨트 기능은 이 경로에서 제공하지 않습니다. 타임스탬프를 얻지 못하면 GPU 시간은 미측정입니다.
- 소프트웨어 WebGL 2에서는 **Shift+P** 저장에 수십 초가 걸릴 수 있습니다. 장치 연결이 끊기던 두 사례에서 [PNG 저장 직전과 고해상도 지표를 그리기 전에 앞선 작업의 완료를 확인](docs/capture.ko.md)해 해결했습니다. 편집 중인 월드를 먼저 저장하세요. 다른 기기에서도 문제가 생기면 앱을 다시 열고 **P**로 미리보기를 저장하세요.
- [개발 범위와 레퍼런스](docs/scope.ko.md)에 원 프로젝트와의 관계, 다음 실험과 제약을 기록했습니다. 저장소와 패키지는 비공개입니다.
