# Everlight Engine · 월드와 촬영 가이드

주제별 전체 문서는 [문서 목차](../../../docs/README.md)에서 찾을 수 있습니다. 이 가이드의 명령은 모두 저장소 루트에서 실행합니다.

[함수 합성과 게임 규칙](../../../docs/guides/language/composition.ko.md)에서 TypeScript로 월드를 만들고 Studio의 **합성** 탭에서 날씨와 조명, 입력 시각을 편집하는 방법을 설명합니다.

[시간과 게임 데이터](../../../docs/guides/language/time-and-data.ko.md)에서 작품별 날씨를 편집하고, 여러 스키마와 데이터를 검증하고, 게임 시계로 리플레이 시각을 지정할 수 있습니다.

저지대의 바위에서 수십 km 너머의 능선과 거대 구조물까지, 한 공간에서 탐색하고 촬영하는 데스크톱 그래픽스 엔진입니다. **한 실행 파일에서 월드 JSON을 교체**합니다. Studio와 Player, PNG 캡처가 같은 시간 평가기와 카메라, 생성기, 렌더러를 사용합니다.

[최초 명세](Astra-Engine-Kickoff.ko.md) · [실행](#실행) · [지형 실습](../../../docs/guides/world/fieldkit.ko.md) · [지형 생성](../../../docs/guides/world/terrain.ko.md) · [참고 사진](../../../docs/references/README.md) · [월드 제작](../../../docs/guides/world/worlds.ko.md) · [렌더링 수학과 구조](../../../docs/guides/architecture/architecture.ko.md) · [50km 정밀도 실험](../../../docs/guides/studies/rendering/precision.ko.md) · [독립 코어](../../../docs/guides/architecture/core.ko.md) · [기존 배포판의 검증과 성능](../../../docs/records/release.ko.md) · [실험 기록](../../../docs/records/terrain-verification.ko.md) · [의존성](../../../docs/guides/architecture/dependencies.ko.md)

[시네마틱 런타임 TODO와 연구 자료](REALTIME.md) · [자연환경 TA 피처 29개](../../../docs/features/ta/README.md) · [TA 아키텍처](../../../docs/features/ta/29-architecture.ko.md) · [Studio 지형 분석 실습](../../../docs/features/ta/analysis-guide.ko.md) · [사막과 산맥 실기 검증](../../../docs/features/ta/landscape-guide.ko.md)

모든 월드에서 **재질 텍스처 자동 관리**가 기본으로 켜집니다. 끄려면 월드의 `render`에 `"materialStreaming": false`를 지정합니다. [예산 설정과 PBR 모델 216개 비교](../../../docs/guides/studies/rendering/material-streaming.ko.md)

### [Brimvík · 해식 협곡](../worlds/10-brimvik.json)

![자갈 해변에서 본 주상절리와 해식 아치](../../../docs/stills/10-brimvik.jpg)

[로컬 Megascans 준비 및 렌더 비교](../../../docs/guides/studies/worlds/brimvik.ko.md)를 따라 `npm --prefix examples/studio run build:coast`와 `npm --prefix examples/studio run build`를 실행한 뒤 `npm --prefix examples/studio run play:coast`로 엽니다. 해변에서 **WASD**로 걷고 왼쪽 드래그로 시선을 돌립니다. **B**는 12개 시점 순환, **K**는 암반 상세도 비교, **R** 다음 **Space**는 30초 경로 재생입니다.

스캔 2,927개의 텍스처 예산은 기본 136MiB입니다. **I**로 사용량을 확인하고 [화질과 전환 시간 비교](../../../docs/guides/studies/rendering/texture-budget.ko.md)를 참고해 월드별로 조정할 수 있습니다.

### [Matterhorn · 빙하호의 아침](../worlds/09-matterhorn.json) · 198프레임

![호수 위 고갯길에서 바라본 마터호른과 빙퇴석 능선](../../../docs/stills/09-matterhorn.jpg)

`npm --prefix examples/studio run build` 후 `npm --prefix examples/studio run play:matterhorn -- --bookmark=pass --paused`로 사진 속 고갯길을 엽니다. `bank`는 호숫가, `bay`는 자갈밭, `crown`은 설벽을 가까이 보는 시점입니다. 북마크 없이 실행하면 물가를 따라 걷는 30초 경로가 재생됩니다. Player에서 **0**으로 이 월드를 열고 **B**로 다음 시점에 갈 수 있습니다. [실제 표고와 창작한 호수, 512px 재질 및 전후 비교](../../../docs/guides/studies/worlds/matterhorn.ko.md)를 확인할 수 있습니다.

`npm --prefix examples/studio run play:matterhorn-rocks`는 고갯길의 실사 암반에서 30cm부터 200m까지 물러납니다. **B**로 거리를 고르고 **K**로 가상화, 최상세 고정, 일반 메시, 클러스터 표시를 비교하세요. [거리별 화질과 성능 측정](../../../docs/guides/studies/worlds/matterhorn-rocks.ko.md)

고갯길의 두 암반은 기본으로 [이동 예측과 재질 블렌딩](../../../docs/guides/studies/worlds/matterhorn-prediction.ko.md)을 사용합니다. **I**를 누르면 암반별로 현재 재질, 미리 읽는 재질과 전환 진행률을 볼 수 있습니다. **K**로 형상을 바꿔도 재질 설정은 유지됩니다. 클러스터 표시 중에는 실사 맵을 해제합니다.

- 자동 전환은 `npm --prefix examples/studio run play:matterhorn-rocks -- --bookmark=grain --paused`로 확인합니다.
- [기존 거리별 자동 전환](../../../docs/guides/studies/worlds/matterhorn-adaptive.ko.md)은 `--reactive-material`을 추가합니다.
- 기존 고해상도로 고정하려면 `--original-material`을 추가합니다.
- [다중 스케일](../../../docs/guides/studies/worlds/matterhorn-materials.ko.md)로 고정하려면 `--multiscale`을 추가합니다.

### [Jungfrau · 아이거 아래 여름 목초지](../worlds/07-jungfrau.json) · 0프레임

![스위스 목초지에서 바라본 암벽과 설산](../../../docs/stills/07-jungfrau.jpg)

풀포기 사이로 보이는 이끼의 높낮이와 바위 틈의 마른 풀을 따라가세요. `npm --prefix examples/studio run play:jungfrau -- --bookmark=cushion --gate`로 지표 가까이에서 시작합니다. `V`를 누르면 잎과 꽃이 사라져 낮은 이끼층을 볼 수 있습니다. 다시 `V`로 돌아와 `T`로 눈높이에 서고 `WASD`로 걷습니다. `Shift+V`로 표현 방식을 바꾸고 `I`로 현재 단계를 확인합니다. `M`을 누르면 바람이 들립니다. 라우마강에서는 물가에 가까워지며 물소리도 커집니다. [풀잎을 끈 비교 사진](../../../docs/stills/alpine-cushion-trace.jpg)과 [같은 시점에 잎과 꽃을 더한 사진](../../../docs/stills/alpine-cushion.jpg)에서 표면과 실제 풀의 역할을 구분할 수 있습니다.

### [Romsdalen · 라우마강 협곡](../worlds/08-romsdalen.json) · 0프레임

![노르웨이의 강과 양옆의 긴 암벽](../../../docs/stills/08-romsdalen.jpg)

`npm --prefix examples/studio run play:romsdalen -- --bookmark=riverside --gate`에서 강을 따라가며 자갈과 초지의 경계, 낮은 햇빛과 반사를 확인하세요. [스위스와 노르웨이의 식생 렌더링, 실제 속도와 제작법](../../../docs/features/ta/alpine-guide.ko.md)을 함께 볼 수 있습니다.

롬스달렌의 [다층 PBR 지표](REALTIME.md#잔디-없이-검증하는-다층-지표)를 잔디 없이 보려면 `npm --prefix examples/studio run build`와 `npm --prefix examples/studio run test:materials`를 실행한 뒤 `npm run player -- --open=artifacts/materials/webgpu/layered.json --bookmark=soil --paused --gate`로 엽니다. 같은 구도의 기존 재질은 `original.json`입니다. `shoal`은 물가, `grains`는 낮은 강둑, `stones`는 전경입니다. 원본 월드에서는 `render.passes.layeredMaterials`로 전환하며 잔디 설정은 유지됩니다. 웹용 테스트의 WebGL 2 결과는 `npm --prefix examples/studio run test:materials -- --gl`로 생성합니다.

`npm --prefix examples/studio run build` 후 `npm --prefix examples/studio run play:virtual -- --gate`로 롬스달렌의 [가상화 지오메트리 실험](REALTIME.md#가상화-지오메트리-실행과-검증)을 실행합니다. `--clusters`를 추가하면 GPU 메시릿을 색으로 구분합니다. **I**로 페이지 수와 GPU 측정값을 확인하세요.

`npm --prefix examples/studio run play:direct -- --bookmark=stones --gate`는 역방향 깊이 WebGPU에서 GPU가 클러스터 계층을 직접 순회하고 압축 정점과 삼각형을 읽는 경로를 엽니다. `NATIVE_GPU=1 npm --prefix examples/studio run test:direct`로 CPU 기준값과 비교합니다.

`npm --prefix examples/studio run play:geology -- --bookmark=outcrop --paused --gate`로 두 실사 스캔을 배치한 롬스달렌을 엽니다. `outcrop`은 젖은 바위 근접, `strata`는 절벽, `valley`는 전경입니다. Studio의 **실사 절벽과 강둑** 옵션과 [TypeScript 배치 예제](../host/geology.ts)에서도 같은 자산을 사용합니다. `--terrain-pages`를 더하면 중앙 산악 지형과 원경 64개 링도 화면 오차에 따라 세 단계를 오갑니다.

#### 다섯 기능을 함께 켠 롬스달렌

![여울의 바위와 수면에 반사된 햇빛, 멀리 보이는 설산](../../../docs/stills/cinematic-run.jpg)

`npm --prefix examples/studio run build` 후 `npm --prefix examples/studio run play:cinematic -- --bookmark=run --paused --gate`로 위 장면을 엽니다. WebGPU에서 클러스터 계층 순회, 압축 페이지 업로드, 두 실사 스캔, 산악 지형 페이지, 근접 바위의 미세 변위를 함께 켭니다. **I**로 선택한 면 수와 캐시 상태를 봅니다. [구현 범위와 재현 방법](REALTIME.md#다섯-기능의-통합-검사)을 참고하세요.

**엔진에서 촬영한 3840×1600 화면**　[여울](../../../docs/stills/cinematic-run.jpg) · [강둑](../../../docs/stills/cinematic-lip.jpg) · [젖은 바위](../../../docs/stills/cinematic-outcrop.jpg) · [두 바위 사이](../../../docs/stills/cinematic-cross.jpg) · [역광](../../../docs/stills/cinematic-peaks.jpg) · [협곡 전경](../../../docs/stills/cinematic-valley.jpg)

`--bookmark=lip`은 수면 45cm 위에서 본 강둑입니다. `run`은 여울, `cross`는 두 바위 사이, `peaks`는 역광 전경입니다. **Space**를 누르면 바위 주변에서 흐름이 갈라지고 하류에 물결이 생깁니다. `play:cinematic`에 포함한 이 효과만 켜려면 `npm --prefix examples/studio run play:romsdalen -- --river-flow --bookmark=stones --gate`를 사용하세요. [물길 계산과 한계](REALTIME.md#수심과-바위에-따른-흐름--w06-w09)와 [30초 재생 측정](REALTIME.md#다섯-기능과-강물의-재생-성능)을 확인할 수 있습니다.

### [Namib Sand Sea](../worlds/06-namib.json) · 0프레임

![낮은 햇빛 아래 주홍색 모래 물결이 사구 꼭대기에서 능선을 가르는 장면](../../../docs/stills/ta-namib-crest.jpg)

바람을 등진 짙은 사면을 지나면 산처럼 겹친 사구가 펼쳐집니다. `clay` 북마크로 이동하면 흰 점토가 갈라진 마른 하상을 눈높이에서 볼 수 있습니다. [두 월드의 대조 화면과 프레임 시간](../../../docs/features/ta/landscape-guide.ko.md)을 함께 확인하세요.

### [Krossá Highlands](../worlds/03-krossa.json) · 0프레임

![이끼 낀 현무암과 사초가 자라는 강둑에서 갈라진 빙하수와 능선을 바라본 구도](../../../docs/stills/03-krossa.jpg)

낮은 강둑에서 출발해 492프레임의 모래톱과 720프레임의 구름 사이로 올라갑니다. `T`를 누르면 카메라가 지면이나 수면 위 1.7m로 내려옵니다. `M`으로 지도를 열고 다른 지점을 찾아가세요.

### [Stokksnes](../worlds/04-stokksnes.json) · 0프레임

![검은 사구의 마른 풀, Vestrahorn의 급경사 절벽과 석호](../../../docs/stills/04-stokksnes.jpg)

해안에서 바람에 흔들리는 풀과 모래 물결을 관찰합니다. 300프레임에서는 수평선 위의 산과 석호에 비친 산을 동시에 볼 수 있습니다.

### [Landmannalaugar](../worlds/05-landmannalaugar.json) · 0프레임

![고원의 암벽과 능선 사이로 멀어지는 골짜기](../../../docs/stills/05-landmannalaugar.jpg)

`shelter` 북마크에서 설선을 그대로 둔 채 잔설의 분포를 조절해 보세요. 광물색과 비탈의 결은 지형에 고정되어 있어 카메라가 바뀌어도 같은 자리에 남습니다.

위 여섯 지역 모두 **32km × 32km** 안에서 지면을 따라 탐색하고 편집할 수 있습니다. **생성 → 원경 확장 · 80 km**를 켜면 [바깥 산맥과 해안](../../../docs/guides/studies/rendering/surround.ko.md)을 포함한 전체 범위가 **80km × 80km**로 넓어집니다. [swisstopo·Kartverket·Copernicus 표고](../worlds/relief/NOTICE.txt)에 수로·절개·사구와 작은 요철을 더했습니다. [고산 식생과 암벽](../assets/alpine/NOTICE.txt), 암석과 토양, 모래에는 Poly Haven의 [툰드라](../assets/tundra/NOTICE.txt)와 [사막](../assets/desert/NOTICE.txt) CC0 표면을 가공해 사용합니다. Studio에서 [156장의 현장 사진과 저작자 정보](../../../docs/references/README.md)를 열고 북마크에 연결하거나 [재질색을 추출](../../../docs/guides/world/pigments.ko.md)할 수 있습니다. Player는 월드 데이터와 시드로 배경과 표면을 그립니다.

[사진으로 구도 찾기](../../../docs/guides/world/finder.ko.md)에서는 명암과 색이 비슷한 시점을 고릅니다. [능선 맞추기](../../../docs/guides/world/ridge.ko.md)에서는 사진에 봉우리와 고개를 표시하고, 지형의 실제 윤곽을 따라 렌즈와 방향을 찾습니다. 고른 카메라는 월드 북마크로 저장할 수 있습니다.

[21km 비행](../../../docs/guides/world/crossing.ko.md)에서는 가까운 언덕 뒤로 보이는 설산까지 카메라가 직접 날아갑니다. [구름 아래에서 층 안으로 넘어갈 때](../../../docs/guides/studies/rendering/altitude.ko.md)는 시야 가까운 곳에 적분 표본을 더 배정합니다. 같은 비행을 [원래 지형](../../../docs/references/worlds/crossing.json)과 [촬영용 지형](../../../docs/references/worlds/crossing-detail.json)에서 열 수 있습니다.

<details>
<summary>초기 월드 세 곳과 초대형 건축물 보기</summary>

### [Rime Valley](../worlds/00-rime.json) · 0프레임

![전경의 돌밭에서 호수와 안개를 지나 눈 덮인 능선까지](../../../docs/stills/00-rime.jpg)

네 개의 바위 필드에 인스턴스 2,320개를 뿌렸습니다. 건축 생성기를 비워 근접 그림자와 원경의 대기만으로 크기를 비교할 수 있습니다.

### [Boreal Reach](../worlds/01-boreal.json) · 240프레임

![높이와 간격이 변하는 교각, 호수에 비친 거대한 고리](../../../docs/stills/01-boreal.jpg)

지름 2.24km인 고리와 고가교, 첨탑을 3,351개 부재로 구성했습니다. 합금, 마감재, 발광부를 기준으로 세 묶음으로 제출합니다.

### [Solace Basin](../worlds/02-solace.json) · 192프레임

![건조한 협곡의 석양과 반복되는 첨탑](../../../docs/stills/02-solace.jpg)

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

위 명령은 Studio에서 Krossá를 열고 첫 구도에서 정지합니다. 인자 없이 `npm run dev`를 쓰면 첫 월드인 Rime Valley가 열립니다. 개발 서버는 127.0.0.1의 5173 포트를 씁니다. 개발 창을 닫은 뒤 `npm --prefix examples/studio run build`를 한 번 실행하면 아래처럼 Studio나 Player에서 원하는 구도를 열 수 있습니다.

```sh
npm --prefix examples/studio run build
npm run player -- --open=./docs/references/worlds/crossing-detail.json --gate
npm start -- --world=04-stokksnes.json --frame=300 --gate
npm run player -- --world=03-krossa.json --frame=492 --gate
npm run player -- --world=06-namib.json --gate
npm start -- --world=06-namib.json --bookmark=clay --gate
npm run player -- --world=05-landmannalaugar.json --bookmark=shelter --gate
npm run player -- --world=01-boreal.json --frame=240 --gate
```

Player는 기본적으로 재생합니다. `--paused`는 첫 프레임에 정지하고 `--frame=240`은 24fps 기준 10초로 이동합니다. `--world`에는 내장 파일명을, `--open`에는 외부 JSON 경로를 줍니다. `--bookmark=view-1`은 저장된 자유 시점을 복원합니다. `--webgl`은 명시적으로 WebGL 2를 선택합니다. 반전 깊이는 지원되는 장치에서 기본값입니다. 비교할 때는 `--standard-depth`를 사용합니다.

### 독립 실행 폴더 만들기

```sh
npm run package:desktop
npm --prefix examples/studio run test:desktop
```

현재 OS와 CPU용 Electron, ASAR, 라이선스 파일이 `artifacts/`에 들어갑니다. `artifacts/desktop.json`에 실제 실행 경로가 기록됩니다. 폴더 전체를 유지하세요. macOS에서 앱 옆의 `Jungfrau.command`와 `Romsdalen.command`를 실행하면 해당 월드가 Player에서 바로 열립니다. `Underleaf.command`는 스위스의 이끼 둔덕 앞에서 멈춰 시작합니다. [거리별 비교, 환경음과 상영실을 재현하는 절차](../../../docs/features/ta/alpine-guide.ko.md#재현과-독립-검사)를 참고하세요. ASAR 파일만으로는 Electron이 필요합니다.

| 호스트 | 실행 대상 |
|---|---|
| macOS Apple Silicon | `artifacts/everlight-engine-0.2.0-darwin-arm64/Everlight Engine.app` |
| Windows x64 | `artifacts/everlight-engine-0.2.0-win32-x64/EverlightEngine.exe` |
| Linux x64 | `artifacts/everlight-engine-0.2.0-linux-x64/everlight-engine` |

Linux x64에서 독립 실행 파일을 검증했습니다. macOS의 로컬 임시 서명과 Windows 실행, 실기 GPU 성능 검증은 남아 있습니다. 공개 배포·공증용 빌드는 포함하지 않습니다.

### GPU 없는 Linux 개발 환경

X 서버가 있어야 합니다. 일반 실행에서 쓸 수 있는 어댑터가 없다면 `npm run dev:software`, `npm run start:software` 또는 독립 실행 파일의 `--software`를 사용하세요. 이 선택은 ANGLE의 SwiftShader를 사용합니다. Electron의 렌더러 샌드박스와 context isolation은 유지하고 Node 통합을 끕니다. 실기 30fps를 판단할 때 소프트웨어 수치를 사용하지 않습니다. 개발용 Chromium을 설치한 뒤 `npm --prefix examples/studio run verify:software`로 데스크톱과 브라우저의 회귀 검사를 함께 실행할 수 있습니다.

## 첫 촬영

![참고 사진을 띄우고 강둑의 지형을 살펴보는 Studio](../../../docs/stills/field.jpg)

패널의 사진은 Gretar Skulason의 *Moss And Lava*입니다. [사진과 미리보기의 저자·라이선스](../../../docs/references/README.md#문서에-보이는-사진)

강둑에서 **참고 사진**을 열고 `braids`로 이동합니다. 참고할 사진을 고른 뒤 **T**와 마우스로 눈높이, 화각과 시선을 정합니다. **시점 저장**을 누르면 해당 사진과 카메라가 북마크로 연결됩니다. **Esc**로 패널을 닫고 **⌘S** 또는 **Ctrl+S**로 JSON을 저장합니다. 태양이나 안개를 바꿔도 북마크의 시점이 유지됩니다. **F**로 경로에 돌아갈 수 있습니다.

### 사진과 비슷한 구도 찾기

[사진으로 구도 찾기](../../../docs/guides/world/finder.ko.md)는 156장의 현장 사진이나 직접 연 사진에서 출발합니다. 110개 시점의 명암 배치와 색을 비교하고, 고른 구도를 `finder` 북마크로 저장합니다. 촬영자가 본 장소와 엔진에서 찾은 구도가 얼마나 비슷한지 두 화면을 겹쳐 확인해 보세요.

![왼쪽 해안 사진의 절벽과 오른쪽 Stokksnes 전망](../../../docs/stills/finder-vista.jpg)

위 결과를 [저장한 월드](../../../docs/references/worlds/finder/shore-05.json)로 바로 열 수 있습니다. 빌드 후 다음 명령을 실행하고 **참고 사진**을 누릅니다.

```sh
npm start -- --open=./docs/references/worlds/finder/shore-05.json --bookmark=finder --gate
```

### 현장 사진에서 색을 가져오기

Krossá의 **참고 사진**에서 스포이트를 누릅니다. LAVA-01의 녹색 이끼 사이에 보이는 붉은 식생을 클릭하세요. **이끼 밝은 부분**과 **기존 밝기 유지**를 선택하고 혼합량을 조정한 다음 **색 적용**을 누릅니다. 화면에서 실제로 달라진 부분을 찾으려면 실행 취소와 다시 실행을 번갈아 누르세요. [색 추출 실습](../../../docs/guides/world/pigments.ko.md)에서 색과 빛을 어떻게 다뤘는지 살펴볼 수 있습니다.

### 같은 지형에서 다른 빛 찾기

| [비구름 아래 이끼밭](../../../docs/references/worlds/rainline.json) | [황새풀 습지](../../../docs/references/worlds/cottongrass.json) |
|---|---|
| ![이끼 낀 돌과 능선을 가로지르는 구름 그림자](../../../docs/stills/rainline.jpg) | ![강줄기와 흰 꽃에 닿는 낮은 햇빛](../../../docs/stills/cottongrass.jpg) |

두 파일은 [사진과 대조하며 만든 외부 월드](../../../docs/guides/world/photo-worlds.ko.md)입니다. 같은 Krossá 표고에서 바위와 꽃의 크기, 군락과 햇빛을 바꿨습니다. 위에서 빌드한 앱에 파일을 하나씩 열어 보세요. **Space**로 재생합니다.

```sh
npm start -- --open=./docs/references/worlds/rainline.json --bookmark=field --gate
npm run player -- --open=./docs/references/worlds/cottongrass.json --bookmark=field --gate
```

`node examples/cloud-light.mjs examples/studio/worlds/03-krossa.json`은 첫 북마크에서 구름 사이로 가까운 지표에 빛이 드는 태양 방향을 찾습니다. 방위각과 고도를 Studio에 넣어 지형이 빛을 가리는 곳을 확인하세요.

### 지도에서 새로운 전망 찾기

**M**으로 지도를 연 뒤 이동 높이와 위치를 고릅니다. 다른 촬영 지점도 계속 쓰고 싶으면 **정밀 지점 추가**를 눌러 기존 중심과 최대 8개 지점 사이에 지형 삼각형을 분배합니다. 저장하기 전에 경로와 지표의 간격을 확인하세요.

```sh
npm --prefix examples/studio run scout -- examples/studio/worlds/03-krossa.json valley.json --ceiling=820 --detail
npm run player -- --open=./valley.json --bookmark=vista-1 --gate
```

첫 명령은 지형에서 시야가 열리는 방향을 찾아 새 JSON을 저장합니다. 두 번째 명령은 빌드한 Player로 첫 전망을 엽니다. **B**로 다음 북마크를 둘러보세요. [촬영 지점 찾기](../../../docs/guides/world/scouting.ko.md)에서 탐색 기준과 실제 높이 오차를 살펴볼 수 있습니다.

```sh
npx playwright install chromium
npm --prefix examples/studio run locations -- --scout --detail --ceiling=820
```

`artifacts/locations/everlight-locations.ko.html`에는 세 지형의 렌더 31장과 지도, 원본 월드 및 참고 사진 156장이 들어갑니다. 인터넷 없이 구도와 사진을 비교한 뒤 시점마다 다른 사진을 연결해 새 월드 파일을 저장할 수 있습니다.

![실제 표고 지도와 렌더에서 촬영할 방향을 찾는 로케이션 북](../../../docs/stills/locations.jpg)

### 360°로 둘러보고 구도 가져오기

```sh
npm --prefix examples/studio run panorama -- --size=2048
npm --prefix examples/studio run test:panorama
```

`artifacts/panorama/everlight-panorama.ko.html`을 브라우저에서 엽니다. 각 시점에서 드래그로 방향을, 휠로 화각을 조절한 뒤 **C**로 현장 사진을 비교합니다. **S**로 저장한 JSON은 Studio와 Player에서 열 수 있습니다. [파노라마 설명](../../../docs/guides/world/panorama.ko.md)에 필요한 도구, 장면 선택법, 직접 렌더와의 차이를 정리했습니다.

### 카메라에서 능선까지의 거리 재기

[지형 단면](../../../docs/guides/world/sections.ko.md)을 열고 **설산 너머의 골짜기 → 가장 먼 점**을 눌러 보세요. 화면 중앙선에서 21.12km 앞의 지형을 가리킵니다. 이미지 위에서 마우스를 위아래로 끌면 중앙선의 다른 지점을 잴 수 있습니다. 단면에서 지점을 고르면 앞산에 가린 곳까지 조사할 수 있습니다.

![카메라에서 설산까지 21km에 걸친 단면과 실제 Player의 한 장면](../../../docs/stills/section-distant.jpg)

`everlight-sections.ko.html`은 구도별 월드 24개를 포함하는 오프라인 문서입니다. [지형 실습 폴더](../../../docs/guides/world/fieldkit.ko.md)를 만든 뒤 [별도로 생성](../../../docs/guides/world/sections.ko.md#다시-만들기)할 수 있습니다. **엔진에서 열기**를 누르면 월드 JSON과 해당 시점으로 가는 실행 명령이 나옵니다.

### 움직이는 카메라에서 거리 확인하기

[시차 관찰실](../../../docs/guides/world/motion.ko.md)에서 16초의 카메라 경로를 한 프레임씩 살펴봅니다. 지표에 세 점을 고정한 채 **실제 구도에서의 이동량**과 **카메라 방향과 화각을 고정했을 때의 이동량**을 비교합니다. 첫 강둑 구간에서 눈 위치가 9.26m 변했을 때, 방향과 화각을 고정하면 29m 앞의 지표는 225.70픽셀, 약 5km 밖의 지표는 0.32픽셀 움직였습니다.

```sh
npm run build:core
npm --prefix examples/studio run reel -- --terrain
node examples/studio/scripts/motion.mjs
node examples/studio/tests/motion.mjs
```

Chromium과 FFmpeg의 libx264, ffprobe가 필요합니다. 결과는 `artifacts/motion/everlight-motion.ko.html`입니다. 사진과 지형 관찰실, 지도, 파노라마, 시차 관찰실을 한 폴더로 만드는 방법은 [지형 실습](../../../docs/guides/world/fieldkit.ko.md)에 있습니다.

### 사람 눈높이에서 강둑을 따라 이동하기

[눈높이 경로 생성](../../../docs/guides/world/ground.ko.md)은 카메라를 원래의 진행 방향을 따라 초속 1.5 m로 이동시키면서 지면의 굴곡에 맞춰 높이를 조절합니다. 가까운 바위나 물가에서 촬영하기 위한 월드를 만듭니다.

```sh
node examples/studio/scripts/rail.mjs examples/studio/worlds/03-krossa.json river-walk.json --shift=14 --photos=lava-02,ground-07,lava-09
npm start -- --open=./river-walk.json --bookmark=middle --gate
```

**참고 사진**에서 `GROUND-07`의 어두운 전경과 그 너머에 겹쳐 보이는 산의 밝기를 비교해 보세요. **F**로 경로에 복귀한 뒤 **J**로 0번에 가서 재생합니다.

### 경로가 정해진 컷을 촬영하기

[촬영용 정밀 지점 선정](../../../docs/guides/studies/rendering/fit-terrain.ko.md)은 내가 편집한 카메라 경로에서도 쓸 수 있습니다. 입력 월드와 같은 삼각형 예산에서 화면으로 투영한 지형의 높이 오차를 줄일 배치를 찾습니다. 새 월드로 저장하므로 원래 구도와 자유 탐색용 파일을 유지할 수 있습니다.

```sh
node examples/studio/scripts/fit-terrain.mjs docs/references/worlds/crossing.json flight.json --line
node examples/studio/scripts/sequence.mjs flight.json artifacts/first-shot --end=96 --limit=12
node examples/studio/scripts/sequence.mjs flight.json artifacts/first-shot --end=96 --resume --mp4
```

두 번째 명령은 첫 4초 중 열두 장을 그린 뒤 멈춥니다. 마지막 명령은 저장된 프레임을 검사하고 96장까지 채운 뒤 H.264 영상으로 만듭니다. [시퀀스 출력](../../../docs/guides/world/sequence.ko.md)에서 고해상도 단일 PNG, 촬영 중단과 복구 방법을 설명합니다.

### 구조물의 크기 바꾸기

![실행 중인 Studio에서 외부 월드의 첨탑 높이와 반복 간격을 수정하는 모습](../../../docs/stills/studio.jpg)

1. Studio 상단 이름을 눌러 월드를 바꿉니다. **G**로 2.40:1 구도를 고정한 뒤 **J**에 240을 입력합니다.
2. 구조물이나 바위를 클릭해 생성기를 선택합니다. 숫자 변경은 Enter 또는 포커스 이동으로 반영합니다. **환경**에서 태양 고도와 안개 밀도를 조정합니다.
3. 마우스를 드래그해 자유 카메라로 탐색합니다. **카메라 → 키 저장**으로 해당 구도를 경로에 넣거나 **B**로 북마크만 남깁니다.
4. **Shift+P**로 2592×1080 기준 PNG를 저장합니다. 창의 버튼과 진단은 캡처에 들어가지 않습니다. 지형과 블룸을 포함한 현재 월드 설정은 유지됩니다.
5. **⌘S** 또는 **Ctrl+S**로 JSON을 저장합니다. 다른 이름으로 저장한 파일도 드래그하거나 아래처럼 열 수 있습니다. [직접 만드는 예제](../../../docs/guides/world/worlds.ko.md)에서는 새 월드를 빌드 후 추가합니다.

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
| Studio M | 지형 지도에서 위치 이동, 수심·삼각형 크기 확인, 세부 중심 변경과 [경사·사면향·볼록/오목·집수·바람 분석](../../../docs/features/ta/analysis-guide.ko.md) |
| − / + | 속도를 절반 또는 두 배로 변경. 1~4,000m/s |
| G · H · Esc | 2.40:1 구도, 패널 또는 HUD 숨기기, 복귀·닫기 |
| P · Shift+P | 현재 내부 해상도와 기준 해상도의 PNG |
| 백틱 | GPU 진단, 내부 크기와 DPR, CPU 제출, GPU 표본, 드로우콜, 삼각형 |
| ⌘O / Ctrl+O | 데스크톱에서 JSON 열기 |
| Studio I · B | 속성 패널, 북마크 추가 |
| Studio ⌘S · ⌘Z · ⌘Shift+Z | 다른 이름으로 저장, 실행 취소, 다시 실행. Windows·Linux는 Ctrl |
| Player 1~9, 0 · N / Shift+N | 목록에서 직접 선택(0은 열 번째), 다음·이전 월드 |
| Player I · B | 진단, 다음 북마크로 이동 |
| Player V · Shift+V | 고산 초지 원본과 선택한 식생 단계 비교, 다음 단계 선택 |
| Player M | 고산 초지에서 바람과 물소리 켜기·끄기 |

`--bookmark` 또는 `--frame`으로 시작하면 두 호스트 모두 해당 시점으로 첫 화면을 그리고 정지합니다. 소프트웨어 장치에서 정지한 채 진단을 열면 추가 드로우를 제출하지 않습니다. GPU 타이머가 있으면 다음 카메라 이동이나 재생부터 표본을 수집합니다.

### 개발과 테스트

- 고산 초지는 `npm --prefix examples/studio run bench:alpine`, `npm --prefix examples/studio run test:alpine-views`, `npm --prefix examples/studio run report:alpine` 순으로 측정하고, `artifacts/alpine/compare.ko.html`에서 두 조건을 겹쳐 봅니다. [실행 환경과 영상 촬영 절차](../../../docs/features/ta/alpine-guide.ko.md)를 먼저 확인하세요.

```sh
npm run check
npm test
npm --prefix examples/studio test
npm run sample
npm run world:check -- examples/studio/worlds/01-boreal.json --frame=240
npm --prefix examples/studio run bench:terrain
npm --prefix examples/studio run bench:sampling
npm run test:consumer
npm --prefix examples/studio run verify:desktop
npm --prefix examples/studio run atlas
```

- `npm --prefix examples/studio run verify:desktop`은 순수 로직과 ESM 소비자, 빌드, ASAR, Player, 독립 실행 파일, 저장·재개방과 이미지 비교를 순서대로 실행합니다. 가상 디스플레이의 소프트웨어 검사에는 명시적으로 `SOFTWARE_GPU=1`을 지정합니다.
- `npm --prefix examples/studio run dev`는 개발용 브라우저 호스트입니다. `examples/studio/worlds/*.json`에 파일을 복사하고 이름·시드·지형·생성기를 바꾸면 개발 중 카탈로그에서 열 수 있습니다. 외부에서 직접 연 파일은 다시 열어야 합니다. 소스 JSON과 Studio에서 같은 값을 수정하면 편집기 값을 남기고 충돌한 필드를 알립니다. 원본 다시 읽기와 앱 종료 전에는 저장하세요.
- `npm run world:check -- <파일.json> --frame=240`은 GPU 없이 문서를 읽고 지형과 인스턴스를 생성합니다. 경로가 지형이나 수면에 닿는 시각, 시선이 사라지는 프레임, 지형 밖의 표본을 경고합니다.
- `npm --prefix examples/studio run atlas`로 사진 156장의 검색과 2장 비교를 지원하는 오프라인 자료집을 만듭니다. 개발용 Chromium을 설치한 뒤 `npm --prefix examples/studio run study`를 실행하면 같은 프레임에서 조건 하나씩을 바꾼 여덟 쌍을 그려 `artifacts/study/everlight-terrain-study.ko.html`로 저장합니다. `npm --prefix examples/studio run test:study`는 이 문서에서 월드 16개를 다시 꺼내 검증합니다.
- `npm --prefix examples/studio run bench:sampling`은 지형의 분할 방법에 따른 거리별 표면 높이 오차를 비교합니다. `npm --prefix examples/studio run bench:horizon`은 구름의 적분 간격을 바꾸고 산 능선 주위의 색 오차를 잽니다.
- `npm --prefix examples/studio run bench:sites`는 18개 지점에서 지표 높이와 가까운 능선의 투영 오차를 잽니다. `npm --prefix examples/studio run bench:msaa`는 렌더 타깃을 읽어 픽셀 안의 [MSAA 표본 위치](../../../docs/measurements/v0.2.0/pilot/observations.ko.md)를 구합니다.
- `npm --prefix examples/studio run test:sky-views`는 물가의 합성 순서와 반사 유무에 따라 하늘이 변하지 않는지 검사합니다. [구름이 사라진 원인과 해결 과정](../../../docs/guides/studies/rendering/sky-views.ko.md)에서 `npm --prefix examples/studio run compare:captures`로 두 렌더링 경로의 차이가 가장 큰 영역을 찾는 방법도 설명합니다.
- `npm --prefix examples/studio run test:weather-cache`는 롬스달렌에서 계곡 안개를 픽셀당 256회 적분한 화면과 비교합니다. 바람·화각·원점·해상도 변경과 같은 화면 재렌더링도 검사합니다. `GL=1`을 붙이면 WebGL 2에서 캐시를 켜고 끈 화면을 비교합니다.
- `NATIVE_GPU=1 npm --prefix examples/studio run bench:weather -- --playback`은 1728×720에서 대기 캐시를 끄고, 켜고, 다시 켜고, 끄는 순서로 측정합니다. `--cinematic`을 추가하면 지형 페이지·바위 스캔·미세 변위·강 흐름을 함께 켭니다. [측정 범위](REALTIME.md#계곡-안개와-하늘-캐시)와 원자료 `artifacts/weather-cache/{base,cinematic}.json`을 함께 확인하세요.
- `npm --prefix examples/studio run report`는 이전 [v0.1.1의 검증 기록](../../../docs/records/verification.ko.md)으로 오프라인 문서 `artifacts/everlight-engine-0.1.1-lab.ko.html`을 만듭니다.
- `npm --prefix examples/studio run bench:terrain`은 GPU 없이 721개 시점에서 지형 분할 수에 따른 바위의 화면 이동을 잽니다. 일반 미리보기 설정은 바위의 위치를 유지합니다. 격자를 직접 바꾸려면 **생성 → 지형 분할**을 사용하세요.
- `npm --prefix examples/studio run bench:landscape`는 나미브와 란드만날라우가르의 카메라 경로, 이동, 편집 대조 화면을 기록합니다. `npm --prefix examples/studio run report:landscape`는 해시와 분위수를 검사하고 `artifacts/landscape/compare.ko.html`을 만듭니다. [실기 설정과 측정 기준](../../../docs/features/ta/landscape-guide.ko.md)을 참고하세요.
- `npm --prefix examples/studio run reel -- --landscape`는 같은 두 월드의 30초 경로를 각각 렌더해 60초 MP4로 저장합니다. `npm run package` 후 `npm --prefix examples/studio run record:walk`는 Player에 이동·시선 입력을 보내 월드별 18초 WebM을 녹화합니다.
- `npm --prefix examples/studio run reel -- --terrain`은 새 지형 세 곳의 카메라 검사 MP4를 `artifacts/`에 만듭니다. 1920×800, 24Hz 표본 384장으로 16초 분량입니다. `npm --prefix examples/studio run reel`은 초기 월드 세 곳의 12초 검사입니다. 개발용 Chromium, FFmpeg의 libx264와 ffprobe가 필요합니다. 파일 재생률과 엔진의 실제 FPS는 구분합니다.
- `npm run schema`는 VS Code용 [JSON Schema](../../../docs/schemas/world.schema.json)를 재생성합니다. 필드 경계와 기본값은 [Zod](../../../packages/engine/src/world.ts)와 [공통 범위](../../../packages/engine/src/limits.ts)에서 관리합니다.
- `npm run package:core`는 DOM·Three.js·Electron에 의존하지 않는 ESM 코어와 타입 선언, 예제 파일을 tarball로 만듭니다.

### Apple Silicon 실기 검증

arm64 Node에서 설치한 뒤 전원 모드와 디스플레이 조건을 기록하고 실행합니다. 브라우저 검사는 127.0.0.1의 5199 포트를 순서대로 사용합니다.

```sh
npx playwright install chromium
npm --prefix examples/studio run verify:mac
```

실기 검사는 자동으로 소프트웨어 모드로 변경하지 않습니다. `artifacts/profile/results.json`에 장치, 설정, 초기화, 워밍업 뒤 표본, 구간별 p50과 p95를 남깁니다. Windows와 Linux에서는 `npm --prefix examples/studio run verify:native`를 사용할 수 있습니다. 세부 명령과 실제 수행 결과는 [검증 기록](../../../docs/records/terrain-verification.ko.md)에 있습니다.

## 현재 경계

- 첫 실기 목표는 Apple Silicon, 내부 1920×800에서 33.3ms입니다. GPU가 없는 Linux의 실행 검증만으로 이 목표나 운영체제 간 픽셀 일치를 보장할 수 없습니다.
- 지형은 유한합니다. 세부 중심은 지도에서 옮길 수 있고 위치에 따라 촘촘함이 달라집니다. 촬영 중 지형 타일을 연속으로 교체하지 않습니다. 물은 한 높이의 평면이며 구름의 빛과 수로의 흐름은 근사합니다. 고산 초지의 지표 추적은 바위 주변에서 높이를 완만하게 올립니다. 그 밖의 지형이나 구조물에는 개별 충돌 처리가 없습니다.
- 플랫폼과 GPU에 따라 WebGL 2로 대체할 수 있습니다. 컴퓨트 기능은 이 경로에서 제공하지 않습니다. 타임스탬프를 얻지 못하면 GPU 시간은 미측정입니다.
- 소프트웨어 WebGL 2에서는 **Shift+P** 저장에 수십 초가 걸릴 수 있습니다. 장치 연결이 끊기던 두 사례에서 [PNG 저장 직전과 고해상도 지표를 그리기 전에 앞선 작업의 완료를 확인](../../../docs/guides/studies/rendering/capture.ko.md)해 해결했습니다. 편집 중인 월드를 먼저 저장하세요. 다른 기기에서도 문제가 생기면 앱을 다시 열고 **P**로 미리보기를 저장하세요.
- [개발 범위와 레퍼런스](../../../docs/guides/architecture/scope.ko.md)에 원 프로젝트와의 관계, 다음 실험과 제약을 기록했습니다. 저장소와 패키지는 비공개입니다.
