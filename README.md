# Astra Engine · v0.1.1

저지대의 바위에서 수십 km 너머의 능선과 거대 구조물까지, 한 공간에서 탐색하고 촬영하는 데스크톱 그래픽스 엔진입니다. **한 실행 파일에서 월드 JSON을 교체**합니다. Studio와 Player, PNG 캡처가 같은 시간 평가기와 카메라, 생성기, 렌더러를 사용합니다.

[최초 명세](Astra-Engine-Kickoff.ko.md) · [월드 제작](docs/worlds.ko.md) · [렌더링 수학과 구조](docs/architecture.ko.md) · [50km 정밀도 실험](docs/precision.ko.md) · [독립 코어](docs/core.ko.md) · [검증과 성능](docs/verification.ko.md) · [의존성](docs/dependencies.ko.md)

### [Rime Valley](worlds/00-rime.json) · 0프레임

![전경의 돌밭에서 호수와 안개를 지나 눈 덮인 능선까지](docs/stills/00-rime.jpg)

네 개의 바위 필드에 인스턴스 2,320개를 뿌렸습니다. 건축 생성기를 비워 근접 그림자와 원경의 대기만으로 크기를 비교할 수 있습니다.

### [Boreal Reach](worlds/01-boreal.json) · 240프레임

![높이와 간격이 변하는 교각, 호수에 비친 거대한 고리](docs/stills/01-boreal.jpg)

지름 2.24km인 고리와 고가교, 첨탑을 3,351개 부재로 구성했습니다. 합금, 마감재, 발광부를 기준으로 세 묶음으로 제출합니다.

### [Solace Basin](worlds/02-solace.json) · 192프레임

![건조한 협곡의 석양과 반복되는 첨탑](docs/stills/02-solace.jpg)

같은 포맷으로 수면을 없애고 계단형 암반과 반복 첨탑을 배치한 세 번째 예제입니다. 위 세 장은 엔진에서 2592×1080으로 그린 결과를 문서용으로 축소한 것입니다. 배경, 모델과 표면 무늬는 코드와 월드 데이터에서 생성합니다.

## 실행

저장소에 접근할 수 있는 계정, Node.js 24와 npm, 그래픽 디스플레이와 WebGPU 또는 WebGL 2가 필요합니다. 처음 설치·실행할 때 npm 패키지와 현재 OS용 Electron 바이너리를 내려받습니다.

```sh
git clone https://github.com/ev3rlit/horizon.git
cd horizon
npm ci
npm run dev
```

기본 창은 정지 상태의 Studio입니다. 개발 서버는 127.0.0.1의 5173 포트를 씁니다. 실행 중인 명령을 닫은 뒤 다음 중 원하는 명령을 실행하세요.

```sh
npm run dev:player -- --world=01-boreal.json --gate
npm run build
npm start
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
| macOS Apple Silicon | `artifacts/astra-engine-0.1.1-darwin-arm64/Astra Engine.app` |
| Windows x64 | `artifacts/astra-engine-0.1.1-win32-x64/AstraEngine.exe` |
| Linux x64 | `artifacts/astra-engine-0.1.1-linux-x64/astra-engine` |

Linux x64에서 독립 실행 파일을 검증했습니다. macOS의 로컬 임시 서명과 Windows 실행, 실기 GPU 성능 검증은 남아 있습니다. 공개 배포·공증용 빌드는 포함하지 않습니다.

### GPU 없는 Linux 개발 환경

X 서버가 있어야 합니다. 일반 실행에서 쓸 수 있는 어댑터가 없다면 `npm run dev:software`, `npm run start:software` 또는 독립 실행 파일의 `--software`를 사용하세요. 이 선택은 ANGLE의 SwiftShader를 사용합니다. Electron의 렌더러 샌드박스와 context isolation은 유지하고 Node 통합을 끕니다. 실기 30fps를 판단할 때 소프트웨어 수치를 사용하지 않습니다. 개발용 Chromium을 설치한 뒤 `npm run verify:software`로 데스크톱과 브라우저의 회귀 검사를 함께 실행할 수 있습니다.

## 첫 촬영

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
| − / + | 속도를 절반 또는 두 배로 변경. 1~4,000m/s |
| G · H · Esc | 2.40:1 구도, 패널 또는 HUD 숨기기, 복귀·닫기 |
| P · Shift+P | 현재 내부 해상도와 기준 해상도의 PNG |
| 백틱 | GPU 진단, 내부 크기와 DPR, CPU 제출, GPU 표본, 드로우콜, 삼각형 |
| ⌘O / Ctrl+O | 데스크톱에서 JSON 열기 |
| Studio I · B | 속성 패널, 북마크 추가 |
| Studio ⌘S · ⌘Z · ⌘Shift+Z | 다른 이름으로 저장, 실행 취소, 다시 실행. Windows·Linux는 Ctrl |
| Player 1~9 · N / Shift+N | 목록에서 직접 선택, 다음·이전 월드 |
| Player I · B | 진단, 다음 북마크로 이동 |

### 개발과 테스트

```sh
npm run check
npm test
npm run sample
npm run world:check -- worlds/01-boreal.json --frame=240
npm run bench:terrain
npm run test:consumer
npm run verify:desktop
npm run report
```

- `npm run verify:desktop`은 순수 로직과 ESM 소비자, 빌드, ASAR, Player, 독립 실행 파일, 저장·재개방과 이미지 비교를 순서대로 실행합니다. 가상 디스플레이의 소프트웨어 검사에는 명시적으로 `SOFTWARE_GPU=1`을 지정합니다.
- `npm run studio`는 개발용 브라우저 호스트입니다. `worlds/*.json`에 파일을 복사하고 이름·시드·지형·생성기를 바꾸면 개발 중 카탈로그에서 열 수 있습니다. 외부에서 직접 연 파일은 다시 열어야 합니다. 소스 JSON과 Studio에서 같은 값을 수정하면 편집기 값을 남기고 충돌한 필드를 알립니다. 원본 다시 읽기와 앱 종료 전에는 저장하세요.
- `npm run world:check -- <파일.json> --frame=240`은 GPU 없이 문서를 읽고 지형과 인스턴스를 생성합니다. 경로가 지형이나 수면에 닿는 시각, 시선이 사라지는 프레임, 지형 밖의 표본을 경고합니다.
- `npm run report`로 [검증 기록](docs/verification.ko.md)을 비교할 수 있는 오프라인 문서 `artifacts/astra-engine-0.1.1-lab.ko.html`을 만듭니다. 두 백엔드의 프레임 시간, 50km에서 1mm 이동, 수면 반사 보정과 지형 격자 교체 효과를 살펴볼 수 있습니다.
- `npm run bench:terrain`은 GPU 없이 721개 시점에서 지형 분할 수에 따른 바위의 화면 이동을 잽니다. 일반 미리보기 설정은 바위의 위치를 유지합니다. 격자를 직접 바꾸려면 **생성 → 지형 분할**을 사용하세요.
- `npm run reel`은 개발용 Chromium, FFmpeg의 libx264와 ffprobe가 필요합니다. 세 월드의 24Hz 표본 288장을 그려 1920×800, 12초짜리 카메라 검사 MP4를 `artifacts/`에 만듭니다. 파일 재생률과 엔진의 실제 FPS는 구분합니다.
- `npm run schema`는 VS Code용 [JSON Schema](docs/world.schema.json)를 재생성합니다. 필드 경계와 기본값은 [Zod](src/engine/world.ts)와 [공통 범위](src/engine/limits.ts)에서 관리합니다.
- `npm run package:core`는 DOM·Three.js·Electron에 의존하지 않는 ESM 코어와 타입 선언, 예제 파일을 tarball로 만듭니다.

### Apple Silicon 실기 검증

arm64 Node에서 설치한 뒤 전원 모드와 디스플레이 조건을 기록하고 실행합니다. 브라우저 검사는 127.0.0.1의 5199 포트를 순서대로 사용합니다.

```sh
npx playwright install chromium
npm run verify:mac
```

실기 검사는 자동으로 소프트웨어 모드로 변경하지 않습니다. `artifacts/profile/results.json`에 장치, 설정, 초기화, 워밍업 뒤 표본, 구간별 p50과 p95를 남깁니다. Windows와 Linux에서는 `npm run verify:native`를 사용할 수 있습니다. 세부 명령과 실제 수행 결과는 [검증 기록](docs/verification.ko.md)에 있습니다.

## 현재 경계

- 첫 실기 목표는 Apple Silicon, 내부 1920×800에서 33.3ms입니다. GPU가 없는 Linux의 실행 검증만으로 이 목표나 운영체제 간 픽셀 일치를 보장할 수 없습니다.
- 고정 32km 격자, 근사 안개와 하늘 구름, 평면 반사, 제한된 방향광 그림자를 사용합니다. 충돌 회피, 무한 지형, 체적 구름과 장시간 영상 제작은 이번 범위 밖입니다.
- 플랫폼과 GPU에 따라 WebGL 2로 대체할 수 있습니다. 컴퓨트 기능은 이 경로에서 제공하지 않습니다. 타임스탬프를 얻지 못하면 GPU 시간은 미측정입니다.
- [개발 범위와 레퍼런스](docs/scope.ko.md)에 원 프로젝트와의 관계, 다음 실험과 제약을 기록했습니다. 저장소와 패키지는 비공개입니다.
