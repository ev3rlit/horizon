# Everlight Engine · 공간형 에디터

**Declarative by Design.**

**Composable by Nature.**

**Data-Driven by Definition.**

**Data-Oriented by Execution.**

**AI-Native by Architecture.**

**An engine that turns imagination into game worlds.**

<details>
<summary>Engine Philosophy · Core Paradigms</summary>

## Engine Philosophy

> We are rethinking how we express games.
>
> Every feature must be expressible as a declaration.
>
> Every declaration must be composable.
>
> Every composition must be usable as a feature in its own right.
>
> Every feature must be reusable as a library.
>
> Every library must expand what the engine can express.
>
> When a feature resists declarative expression, we stay with the problem. We revisit what the feature means and discover the concepts and composition rules we need to express it.
>
> Developers and AI should be free to focus on imagination and creativity without getting lost in implementation details.
>
> Every game we build should improve the engine. As the engine evolves, we should be able to express more complex and beautiful worlds at lower cost.

## Core Paradigms

**Functional Composition + Declarative Programming + Data-Driven Design + Data-Oriented Design + ECS + Reactive Programming + Event-Driven Architecture + Effect System + Relational Modeling + Graph-Based Execution + Rule-Based Programming + Constraint-Based Programming + Schema-Driven Development + Compiler Optimization + AI-Native Architecture**

Declarative programming and functional composition guide every design decision. We draw on other paradigms as needed.

**Object-oriented programming is optional. Composition is essential.**

</details>

## 시작하기

로컬 폴더에서 작업을 이어가려면 **Electron 에디터**를 연다. 브라우저에서도 같은 캔버스와 편집 도구를 쓸 수 있다. 한 창에서 한 프로젝트의 월드 하나를 편집하고 여러 탭으로 동시에 본다.

처음 설치할 때 Node.js 24와 npm을 준비하고 저장소 루트에서 `npm ci`를 실행한다. 실제 창을 표시할 수 있는 데스크톱과 WebGPU 또는 WebGL 2가 필요하다. 아래 명령은 모두 저장소 루트 기준이다.

[체력 실험실 실습](AUTHORING.ko.md)에서 [완성된 공유 파일](examples/vitals.library.yaml)을 불러와 두 패널을 각각 다른 엔티티에 연결하고, 사용 중인 캔버스를 저장해 다시 연다.

### 강화학습 관찰하기

빈 캔버스를 우클릭해 **레이아웃 템플릿 → 강화학습 기본 배치 → 여기에 삽입**을 누른다. **학습 세션 → 기록 열기**에서 [범용 시험 기록](../../docs/features/reinforcement-learning-editor/v3/record/training.json)이 든 폴더를 연다. 병렬 환경 중 하나를 선택해 관측값과 행동을 확인하고 전체 에피소드 보상 추이를 본다. 관리자에서 Spellimals 학습을 시작해 **열람**하고 A~D 중 한 월드를 고르면 **환경 관전**에 [실시간 게임 화면](../../docs/features/reinforcement-learning-editor/v3/implementation.ko.md#watch)이 나온다. 관측값으로 전환하거나 확정된 전투를 재생할 수 있다. 개별 도구는 **강화학습 → 학습 모니터링**, 손패와 전투는 **예제 → Spellimals → Spellimals 학습 분석**에 있다. [실제 학습 시작과 로컬 정책 연결](../../docs/features/reinforcement-learning-editor/implementation.ko.md#start)에 준비 명령과 실행 방법이 있다.

### 실행 중인 여러 월드 관찰하기

[멀티 월드 런타임](../../docs/features/multi-world-runtime/README.md)은 별도 예제다. 저장소 루트에서 `npm run demo:world-runtime`을 실행하고 터미널에 나온 전투 주소를 연다. 게임 우측 상단의 **에디터 열기**를 누르면 새 탭에 **게임 연결됨**이 표시된다. CLI는 터미널에 표시된 같은 세션 경로를 사용한다. 게임을 닫으면 에디터도 연결을 종료한다.

1. A에 고정된 전투를 일시정지한다. B의 장비 미리보기가 움직이는지 확인하고 A를 17틱 진행한다. **명령** 탭에서 실행 주체, 대상, 처리 직후의 틱과 시각을 확인한다.
2. **언어**에서 런타임 언어를 변경한다. 전투는 상속하고 미리보기는 일본어를 유지한다. **성능**은 틱과 뷰 그리기 시간, 미처리 지연, 대기 입력, 엔티티 상태 배열의 바이트 수를 보여 준다.
3. **저장과 분기**에서 전투를 저장하고 새 이름의 분기를 만든다. **공격**을 누르고 60틱을 진행한 뒤 **차이 보기**를 연다. 같은 저장 시점에서 **방어**를 재생하고 **결과**를 비교한다. 분기는 수동으로 진행하며 월드 해제 버튼으로 닫는다.

각 뷰포트의 선택 목록으로 같은 월드를 두 번 고정할 수도 있다. 카메라 버튼은 장면과 위에서 보는 배치도를 전환한다. 게임은 약 100 ms마다 관측 상태를 보내고 명령을 처리하면 바로 갱신한다. 외부에서 대상을 교체한 경우 **이름@세대**를 다시 선택한다. 게임 서버 없이 편집기에서 **월드 열기 → 멀티 월드**(`?sample=worlds`)를 선택하면 이 탭에서 독립 실행한다.

### 폴더에서 편집하고 다시 열기

```sh
npm --prefix packages/editor run sample:project -- "$PWD/Forest Lab"
node --import tsx packages/cli/src/main.ts validate project \
  --project "$PWD/Forest Lab" -f everlight.project.json --json
npm run dev -- --editor
```

첫 명령은 **새 폴더**에만 예제를 만든다. 이미 프로젝트가 있다면 마지막 명령만 실행한다. 기본 포트 5743이 사용 중이면 `npm run dev -- --editor --editor-port=5744`로 연다. 일반 `npm run dev`는 Studio, `npm run dev -- --player`는 Player를 연다.

1. 상단 **폴더 열기**에서 `everlight.project.json`이 있는 **Forest Lab** 폴더를 선택한다. 탐색기의 **worlds → forest.world.yaml**을 클릭하거나 방향키로 이동해 Enter를 누른다. 이름이 같을 때는 검색 결과의 상위 경로와 탐색기 아래 현재 경로를 확인한다. Esc로 검색을 지우고 ⌘/Ctrl+B로 탐색기를 접거나 펼친다.
2. 뷰포트의 선택 목록에서 `east-guard`를 선택해 인스펙터에 고정한 뒤 `west-guard`를 선택한다. 예제에는 이 고정과 선택이 이미 적용돼 있다. 두 높이가 470 m인 상태에서 **고정** 인스펙터의 높이만 **510**으로 바꾸고 Enter를 누른다.
3. **+**로 캔버스를 추가하고 탭 이름을 두 번 눌러 바꾼다. **오른쪽으로 분할**을 눌러 두 뷰를 함께 본다. 월드와 편집 이력을 공유하며 각 캔버스에서 선택과 시점을 따로 바꿀 수 있다.
4. 탐색기의 **수정됨**을 확인하고 **⌘/Ctrl+S**를 한 번 누른다. **월드 저장**과 **Everlight → 원본 저장**도 같은 동작이다. 왼쪽 아래가 **저장됨**으로 바뀌면 원래 경로의 YAML에 동쪽 510 m, 서쪽 470 m가 기록된다. JSON은 JSON으로 저장한다. **배치 저장**(⌘/Ctrl+Shift+S)은 공유할 배치 파일을 따로 내보낸다.
5. 앱을 정상 종료한다. macOS에서는 ⌘Q로 종료하고 같은 실행 명령으로 다시 연다. 마지막 문서를 디스크에서 읽고 활성 탭, 그룹·도구 배치, 고정 대상, 선택과 탐색기 상태를 복원한다. 앱 프로필의 `everlight-editor-v1.json`에 개인 경로와 복원 정보를 기록한다. 공유 배치에는 프로젝트 상대 경로를 사용한다. 임시 카메라, 실행 취소 이력과 비정상 종료 시 초안은 복원하지 않는다.

### 실행 파일로 열기

```sh
npm run package:desktop
# macOS Apple Silicon, 버전 0.2.0
./artifacts/everlight-engine-0.2.0-darwin-arm64/Editor.command
```

빌드가 완료되면 서버 없이 실행할 수 있다. macOS에서는 앱 옆의 **Editor.command**를 열어도 된다. 다른 플랫폼이나 버전에서는 `artifacts/desktop.json`의 `binary` 실행 파일에 `--editor`를 붙인다. 같은 실행 방식과 프로필로 다시 연다. macOS 빌드는 로컬 개발용 서명을 사용한다.

### 저장이 멈추거나 원본이 바뀌었을 때

- 숫자를 입력하는 중에는 **입력 중**이 표시된다. 저장할 때 합칠 수 있는 초안을 한 번에 적용한다. 잘못된 값, 서로 겹치는 편집, 이전 버전의 입력은 해당 도구에서 해결한 후 저장한다. UI는 도구에서 별도로 저장한다. 창 닫기나 파일 전환 중 **취소**를 선택하면 초안이 남는다.
- 외부에서 바뀐 깨끗한 월드는 확인 후 갱신한다. 충돌이 생기면 **비교**로 검토한다. 편집본을 남기려면 **사본 저장**으로 새 파일을 만든다. **디스크 내용으로 교체**를 선택하면 현재 편집과 이력이 사라진다. 원본이 삭제됐거나 읽을 수 없으면 복구 후 **다시 읽기**를 누른다.
- 권한 문제는 원인을 해결한 후 **저장 재시도**를 누른다. YAML 주석·앵커 등 보존할 수 없는 정보가 있으면 원본을 그대로 두고 **사본 저장**을 안내한다. 파일 교체 직전에 내용과 파일 식별값을 확인한다. 마지막 검사와 교체 사이의 동시 쓰기를 완전히 막을 수는 없다.
- 폴더를 옮겼거나 권한을 잃었다면 **프로젝트 다시 선택**으로 연결한다. 깨진 배치는 **기본 배치로 복구**한다. 사라진 고정 대상에는 **대상 없음**이 표시된다. Manifest가 없으면 **단일 월드 열기**로 JSON·YAML을 가져와 사본을 내보낼 수 있다. 프로젝트 파일을 임의로 생성하지 않는다.
- 하위 폴더에 **권한 없음**이 표시되면 해당 폴더의 접근 권한을 복구한 뒤 폴더를 클릭하거나 Enter로 다시 시도한다. 다른 폴더를 계속 탐색할 수 있고 이미 열어 둔 월드와 초안은 유지된다.

### 브라우저에서 열기

```sh
nvm use 24
npm --prefix packages/editor run dev
```

- [예제 목록](http://127.0.0.1:5743/?project=open)에서 **TALUS 픽업트럭**을 연다. 후면에서 테일게이트를 선택하고 인스펙터의 `talus.pickup@1`을 펼쳐 **적재함 길이**를 찾는다. 후방 ¾로 돌아와 슬라이더를 움직인 뒤 실행 취소 한 번으로 원복한다. [독립 앱으로 치수 옮기기와 검증 기록](../../docs/features/procedural-modeling/pickup.ko.md)에서 파일 교환 방법을 확인한다.
- [두 캔버스 비교](http://127.0.0.1:5743/?sample=two-canvases)에서 왼쪽 **구조물**은 두 첨탑을, 오른쪽 **설경**은 지형과 빛을 편집한다. 오른쪽 장면을 드래그해 시점을 바꿔 본다. 두 뷰는 같은 월드와 재생 시각을 공유하고 각각 카메라와 선택을 유지한다.
- [기본 Boreal](http://127.0.0.1:5743/)은 [원본 배치](../../docs/features/spatial-editor/boreal.workspace.json)와 [월드 사본](../../examples/studio/worlds/01-boreal.json)을 연다. [WebGL 2로 열기](http://127.0.0.1:5743/?gl)도 가능하다.
- [다른 월드 열기](http://127.0.0.1:5743/?project=open)에서 JSON이나 YAML을 선택한다. 한 앱은 월드 하나를 편집한다. 다른 월드를 함께 보려면 왼쪽 위 **Everlight → 다른 월드 열기**를 눌러 별도 브라우저 탭을 연다.

개발 서버는 `127.0.0.1:5743`을 사용한다. 포트가 사용 중이면 `npm --prefix packages/editor run dev -- --port 5744`로 실행하고 링크의 포트를 바꾼다. Vite 캐시와 빌드 출력은 이 패키지 아래 `node_modules/.vite-editor`, `dist/`에 둔다.

## 시네마틱 편집

프로젝트 선택 화면에서 시네마틱 편집기를 열거나 주소에 `?project=cinematic`을 붙인다. `@everlight/cinematic-production`의 `createEdits`가 만든 편집 파일을 열면 배치와 원본 프레임, 역할별 테이크와 남은 여유 구간을 확인할 수 있다. 경계 롤은 두 배치 사이의 경계를 옮긴다. 원본 슬립은 해당 배치 안에서 읽는 구간만 옮긴다. 드래그 중에는 미리보기만 갱신하고 놓을 때 적용한다. `사본 저장`으로 내보낸 파일은 [CLI에서 검사하고 다시 편집](../cli/README.md#시네마틱-편집과-파일-출력)할 수 있다.

호스트에 `@everlight/editor/cinematic`의 `CinematicEditor`를 연결하면 `source`에 녹화할 역할 목록과 권한 함수, 관측 구독 함수를 전달할 수 있다. 관측이 연결되면 `역할 녹화`와 `녹화 종료`로 테이크를 만든다. `onTake`는 닫힌 테이크를 받으며 생략하면 JSON 파일로 내려받는다. `onFrame`은 선택한 프레임과 편집 내용을 호스트에 전달한다.

## 캔버스와 도구를 탭으로 다루기

1. 탭 줄의 **+**로 빈 캔버스를 만든다. 빈 곳을 우클릭하거나 상단 **삽입**을 누른다. 접힌 분류를 펼쳐 보거나 검색창에 바로 이름을 입력한다. 개별 도구는 바로 놓고 템플릿은 미리 본 뒤 **여기에 삽입**을 누른다. [강화학습 기본 배치](../../docs/features/reinforcement-learning-editor/v3/implementation.ko.md)도 같은 방식으로 넣는다. 탭을 두 번 클릭하거나 F2를 눌러 이름을 바꾼다. 탭 메뉴에서 현재 배치와 도구를 복제할 수도 있다.
2. 탭을 같은 줄에서 끌어 순서를 바꾼다. 탭이 많으면 줄의 양 끝에서 계속 스크롤된다. 다른 그룹의 탭 줄이나 중앙에 놓으면 그 그룹으로 이동한다. 화면의 상하좌우 가장자리에 놓으면 새 그룹으로 분할한다. 분할선을 끌거나 방향키로 조절하고 두 번 클릭해 반으로 맞춘다.
3. **오른쪽으로 분할** 또는 **아래로 분할**을 누른다. 현재 그룹에 탭이 여러 개면 활성 탭이 옮겨지고, 하나면 옆에 새 캔버스가 열린다. **그룹 최대화**로 작업 한쪽만 크게 본 뒤 Esc로 복원한다. **모든 그룹 합치기**는 실제 배치를 바꾼다.
4. 상단 **도구**에서 **현재 탭에 추가** 또는 **새 탭에서 열기**를 선택한다. 선언 편집기나 독립 플레이도 같은 탭 줄에 놓을 수 있다. 하단의 **캔버스 · 탭 · 분할**은 현재 탭 내부의 도구 배치만 바꾼다.
5. 도구 제목을 끌어 위치를 바꾸고 Shift를 함께 눌러 탭 줄, 다른 도구의 가장자리, 가운데 또는 빈 공간에 놓는다. 도구 메뉴에서 이동, 복제, 분리, 도킹도 가능하다. 선택 추적 인스펙터를 분리할 때는 표시된 고정 대상 또는 새 선택 범위를 확인한다.

작은 창에서는 여러 그룹을 한 줄로 모아 보여 준다. 활성 탭 안에서 도구를 하나씩 크게 보거나 **배치 보기**를 누른다. 창을 다시 키우면 기존 분할이 나타난다. 닫기 전에 주황색 점이 표시된 도구의 미확정 입력을 적용하거나 취소한다. 하단의 미확정 개수를 누르면 해당 도구로 이동한다.

편집 뷰는 실행 시계와 생성 결과를 공유한다. 숨은 뷰 중 최근 두 개는 빠르게 돌아올 수 있도록 장면을 보관한다. 더 오래 숨은 뷰는 장면을 해제하고 다음에 열 때 같은 캔버스와 카메라로 복귀한다. WebGL 2에서 `WEBGL_lose_context`를 지원하지 않으면 장면만 해제하고 장치는 유지한다.

## 브라우저에서 두 첨탑 편집과 복원

1. 기본 Boreal에서 호박색 고정 인스펙터는 `east-guard`, 민트색 선택 추적 인스펙터는 `west-guard`를 가리킨다. 둘 다 470 m다. 고정된 동쪽 높이에 510을 쓰고 Enter로 적용한다. **월드 저장**으로 내려받은 사본에서 동쪽 510 m, 서쪽 470 m를 확인한다.
2. 서쪽 높이에 530을 입력하다가 장면에서 동쪽을 선택한다. 초안에는 원래 서쪽 ID와 530 m가 남는다. 체크 표시로 서쪽에 적용하거나 ×로 버린다. 대상이 삭제되거나 문서 버전이 바뀌면 쓰기가 차단되고 원인과 경로가 표시된다. 포커스를 옮겨도 자동으로 확정되지 않는다.
3. **배치 저장** 후 새 브라우저 탭에서 먼저 저장한 월드 사본을 열고, 상단 폴더 아이콘 **배치 열기**로 배치를 복원한다. 파일명이 달라지면 월드 참조와 누락된 고정 대상을 확인한다. 배치 저장은 게임 편집을 저장하지 않는다.
4. 배치 변경은 하단 실행 취소, 월드 변경은 상단 실행 취소로 따로 되돌린다. 브라우저는 저장하지 않은 편집이 있으면 이탈 전에 확인을 요청할 수 있다. 저장 표시는 다운로드 요청 시점에 바뀐다. 다운로드를 취소했으면 다시 저장한다.

| 내용                                                      | 보관 방식                                                                                                                                                                                                                                                                              |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 확정한 게임 선언                                          | **월드 저장**으로 JSON 사본을 내보낸다. 배치와 개인 설정은 들어가지 않는다.                                                                                                                                                                                                            |
| 도구 ID, 고정 대상, 좌표, 그룹·탭, 활성 인덱스, 분할 비율 | **배치 저장**으로 기본 CLI v1 작업 공간을 내보낸다. 탭 이름·전문 도구·북마크·설명선이 있으면 같은 작업 공간을 `everlight.editor` v1의 `workspace`에 넣고 `notes`에 추가 정보를 담는다. 새 패널, 연결 또는 캔버스 출처가 있으면 `everlight.editor` v2로 저장한다. 빈 캔버스를 포함하면 Workspace v2를 담은 `everlight.editor` v3를 쓴다. JSON과 YAML을 읽는다. |
| CLI 교환                                                  | **Everlight → CLI 배치 저장**으로 기본 슬롯과 레이아웃만 내보낸다. 전문 도구의 역할, 탭 이름 등은 에디터 배치 파일을 함께 보관해야 복원된다.                                                                                                                                           |
| 개인 설정                                                 | **Everlight → 개인 설정 저장 / 열기**로 스냅과 미니맵을 별도로 다룬다.                                                                                                                                                                                                                 |
| UI와 신호 원본                                       | 각 도구에서 UI JSON과 신호 YAML을 별도로 저장한다. 월드에 적용한 동작은 월드 사본에도 반영된다.                                                                                                                                                                                        |
| 세션                                                      | 미확정 초안, 일시적인 화면 확대, 뷰포트 카메라, 재생 위치, 현재 선택과 실행 이력은 탭 전환 중에 유지된다. 파일을 새 세션에서 열면 초기화된다.                                                                                                                                          |

## 자주 쓰는 조작

단축키 표의 Ctrl은 macOS에서 ⌘로도 동작한다. 텍스트·숫자 입력에 포커스가 있을 때는 입력 조작이 우선한다. 브라우저에서 단축키를 가로채면 화면의 검색 버튼과 탭 메뉴를 사용한다.

| 대상        | 조작                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------- |
| 상단 탭     | Alt+N 새 캔버스, Alt+PageUp / PageDown 이전·다음 탭, Alt+1~9 그룹 전환, Alt+Enter 그룹 최대화·복원                        |
| 탭에 포커스 | ← / → 또는 Home / End로 이동, Alt+Shift+← / → 순서 변경, F2 이름 변경, Delete 닫기. 우클릭으로 메뉴, 가운데 버튼으로 닫기 |
| 분할        | Ctrl+\ 오른쪽으로 분할, Ctrl+Shift+\ 아래로 분할                                                                          |
| 빠른 열기   | Ctrl+P 탭·도구 검색, Enter 이동, 탭 결과에서 Shift+Enter 오른쪽으로 열기. Ctrl+Shift+P 또는 `>` 명령 검색                 |
| 도구        | 제목 두 번 클릭으로 전체 화면, Esc 복귀. Ctrl+K로 공간 탐색, 북마크, 설명선 관리                                          |
| 캔버스      | 바탕 드래그·방향키 이동, 휠 확대, 0 맞춤, Shift+바탕 드래그 여러 도구 선택, 이동 중 Alt로 8단위 스냅 해제                 |
| 장면        | 클릭 선택, 드래그 회전, 휠 시야각, WASD와 Q/E 이동, Shift 가속, F 경로 복귀, Space 재생·정지                              |
| 구조물      | G로 위치 편집, 축 드래그 또는 좌표 입력. 방향키 한 단계는 1 m, Shift는 10 m, Alt는 0.1 m. 적용하거나 취소한다.            |
| 소스        | 편집기에 포커스를 두고 Ctrl+G로 줄 또는 `줄:열` 이동. 진단을 누르면 해당 위치가 선택된다.                                 |
| 이력        | Ctrl+Z 게임, Ctrl+Alt+Z 배치. Shift를 더해 다시 실행                                                                      |
| 저장        | Ctrl+S 월드, Ctrl+Shift+S 배치                                                                                            |

## 월드를 만드는 도구

**도구**에서 [기본 패널 26종](src/model/registry.ts)과 프로젝트 패널을 연다. 도구를 옮기면 ID가 유지된다. 복제하면 새 ID를 받고 초안과 스크롤은 독립적으로 관리된다.

- **월드 뷰포트 · 인스펙터 · 계층**에서 선택, 고정, 구조물 복제·이동·삭제와 수치 편집을 한다. 한 캔버스 안에서는 같은 선택 범위를 구독하는 도구가 함께 갱신된다.
- **에셋 · 재질**, **지형 · 조명**, **표면 셰이더**는 월드가 지원하는 재질·지형·렌더 매개변수를 편집한다. **카메라 타임라인**은 경로의 키프레임을 다룬다.
- **선언 편집기**에서 원본은 읽기 전용이다. JSON이나 YAML 사본을 검사한 뒤 적용한다. **행동 규칙**은 월드의 규칙을 편집한다. **UI**는 JSON 선언을 미리 보고 편집한다. TypeScript나 사용자 셰이더 코드를 실행하는 편집 기능은 제공하지 않는다.
- **신호 연결**은 생산자·소비자의 정의, 단위와 시계를 YAML 위치에 연결한다. **게임에 연결**을 적용하면 게임 선언에 규칙이 추가된다. Ctrl+K에서 만든 설명선은 에디터 배치에만 남는다.
- **독립 플레이**는 시작한 시점의 월드 사본과 별도 런타임을 쓴다. 편집을 반영하려면 **최신 월드로 재시작**을 누른다. 화면에서 사라지면 기본적으로 멈춘다. **화면 밖에서도 실행**을 켜면 숨겨진 동안에도 실행한다. **실행 정보**에서 뷰와 프레임 상태를 확인한다.

## 명령, 패키지와 공유

**Everlight → 명령 검토**에서 [두 캔버스 예제](examples/two-canvases.commands.json) 또는 [두 첨탑 편집 예제](examples/boreal.commands.json)를 불러온다. 두 예제의 기준은 수정 전 기본 Boreal과 배치·게임 버전 0이다. 직접 링크는 이 중 고정된 두 캔버스 예제만 시작 배치로 계산한다.

- `everlight.commands` v1에는 기준 문서·버전, 작업 ID와 선행 작업이 있다. 탭이 여러 개면 `tool.add`와 `workspace.edit`에 `canvas` ID를 지정한다. `workspace.tab`은 탭 생성, 이름 변경, 이동과 그룹 합치기 등을 선언한다.
- 게임 쓰기는 기본으로 꺼져 있다. 작업과 허용 범위를 고르고 변경 경로·전후 값을 검토한 뒤 적용한다. 선행 작업이 빠지거나 검토 후 기준 버전이 바뀌면 다시 검토해야 한다. 최근 명령 묶음은 기준 버전이 유효할 때 **그룹 실행 취소 / 다시 실행**으로 함께 복구할 수 있다.
- **배치 재현 명령 저장**으로 현재 배치를 새 세션에서 만들 명령을 내보낸다. 다른 프로젝트의 배치는 **패키지 가져오기**로 열어 도구 ID 충돌, 필요한 확장, 고정 대상을 확인한다.
- **변경 공유**에서 배치와 게임을 선택해 기준본과 현재 사본을 파일로 전달한다. 같은 브라우저에서 같은 출처와 월드로 연 탭끼리는 각각 연결을 켜고 제안을 주고받을 수도 있다. 로컬 편집과 충돌하면 선택한 값을 검토한 뒤 적용한다. 원격 협업 서버, 자동 전송, 자동 적용은 없다.

## 패널과 캔버스

AI는 [공개 API](PANELS.ko.md#기본-패널에서-파생하기)로 일반 패널을 만들거나 기본 패널을 파생해 프로젝트에 등록하거나 공유 파일로 전달한다. [전문 패널의 영역](../../docs/features/semantic-spatial-interface/v3/panel-inventory.ko.md)은 기존 렌더러에서 동작한다. 공유 파일은 **캔버스 → 패널 공유 → 공유 파일 가져오기**에서 연결한다. **도구**에서 완성된 패널을 선택하면 다른 캔버스 객체처럼 이동·복제·도킹할 수 있다.

예를 들어 월드 뷰포트에서 재생 막대를 빼거나, 실행 정보에 구름량을 추가하거나, [인스펙터의 필드](PANELS.ko.md#구조물-인스펙터-확장)를 바꿀 수 있다. Boreal Reach에서 **배치 열기**로 [배치 예시](../../docs/features/semantic-spatial-interface/v3/evidence/panels/foundation.editor.json)를 열면 원본과 파생판을 같은 캔버스에서 쓸 수 있다.

React로 만든 프로젝트 전용 도구를 **도구 추가** 메뉴에 등록하거나 프로젝트에 공간 캔버스를 넣으려면 [프로젝트 도구 등록](PANELS.ko.md#프로젝트-도구-등록)을 참고한다. [UI Demo](../../examples/uidemo/README.md)는 화면과 컴포넌트 예시, 디자인 설정을 같은 캔버스 위에 배치한다.

**캔버스 → Gameplay**로 게임 계층·뷰포트·엔티티 속성·규칙 편집기·실행 인스펙터·콘솔·문제를 함께 연다. **내 캔버스로 저장**은 현재 탭을 재사용하는 선언을 만든다. **패널 공유**에서 패널 또는 캔버스와 의존성을 묶어 내보내고 다른 프로젝트에서 대상을 재지정한다.

[구현 경계와 확장 절차](PANELS.ko.md)에서 선언, 실행과 저장의 담당 모듈을 확인할 수 있다. [실습 안내](AUTHORING.ko.md)에 두 프로젝트 생성법과 [공유 예제](examples/vitals.library.yaml), 실패한 저장의 복구 방법이 있다. 프로젝트 폴더에는 패널과 캔버스 버전·월드별 연결을 `everlight.authoring.json`으로 별도 저장한다. 이 파일은 캔버스 저장이나 공유 등록이 성공하면 갱신된다. 재생 중 상태는 포함되지 않는다.

## 검사와 증거

저장소 루트에서 실행한다. 루트 검사와 별개로 에디터 전용 명령을 사용한다.

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor test
npm --prefix packages/editor run build
npm --prefix packages/editor run test:browser
npm --prefix packages/editor run test:sample
npm --prefix packages/editor run test:canvases
npm --prefix packages/editor run test:roundtrip
npm --prefix packages/editor run test:production
```

프로젝트와 Electron 인수 시험은 임시 프로젝트와 격리된 프로필을 사용한다. 독립 앱 시험 전에 `npm run package:desktop`을 실행한다.

```sh
npm --prefix packages/editor run test:project
(
  set -e
  for t in electron project-switch explorer project-save project-watch project-leave project-resume project-recovery; do
    EDITOR_MODE=standalone npm --prefix packages/editor run "test:$t"
  done
)
npm --prefix packages/editor run test:project-acceptance
npm --prefix packages/editor run test:project-launcher
```

게임 패널은 다음 명령으로 검증한다. 아래의 마지막 두 명령은 독립 앱 빌드가 필요하다. [단계별 게임 패널 검증 기록](../../docs/features/composable-canvas/progress.ko.md)에 실행별 파일, 이미지와 관찰값이 있다.

```sh
export PANELS_EVIDENCE=1
npm --prefix packages/editor run test:foundation-catalog
npm --prefix packages/editor run test:foundation-panels
npm --prefix packages/editor run test:composer
npm --prefix packages/editor run test:library-browser
npm --prefix packages/editor run test:panel-settings
npm --prefix packages/editor run test:authoring-responsive
EDITOR_MODE=standalone npm --prefix packages/editor run test:panel-acceptance
npm --prefix packages/editor run test:panel-launcher
```

일반 Electron 시험은 `EDITOR_MODE=dev`(기본), `asar`, `standalone`을 지원한다. `EDITOR_BUILD_ROOT`에 별도 빌드 루트를 지정할 수 있다. `NATIVE_GPU=1`은 실제 GPU 사용을 검사하고 `GL=1`은 WebGL 2를 요청한다. 소프트웨어 비교는 `SOFTWARE_GPU=1 GL=1 npm --prefix packages/editor run test:production`으로 로컬 Chrome에서 실행할 수 있다. 이 테스트는 격리한 브라우저 프로필에서만 SwiftShader를 허용한다. Electron에서는 같은 두 환경 변수를 사용해 `test:electron`을 실행할 수 있으나 macOS에서 WebGL 2 장치가 제공되지 않을 수 있다. 실제 결과는 `electron.json`의 `device`나 브라우저 `report.json`에서 확인한다.

`test:project-acceptance`는 독립 실행 파일과 실제 로드한 ASAR를 확인하고 YAML과 JSON을 각각 저장 후 재실행한다. 자동 시험은 OS 선택 응답만 대체한다. `NATIVE_PICKER=1 npm --prefix packages/editor run test:project-acceptance`에서는 YAML의 첫 폴더 선택을 취소한 뒤 두 번째 창에서 터미널에 출력된 임시 **Forest Lab YAML**을 선택한다. 고유 표식을 확인한 뒤 편집을 시작한다. 실행별 `artifacts/editor/project-explorer/acceptance-standalone-*/`의 `electron.json`, `yaml/`, `json/`에 실행 정보, 화면, 원본과 저장본, 별도 프로세스의 전체 선언 비교 결과가 남는다. [단계별 검증 기록](../../docs/features/project-explorer/progress.ko.md)에 실제 실행 환경과 실패·재시험을 기록했다.

`test:project-launcher`는 macOS에서 사용자가 여는 `Editor.command`를 직접 실행한다. 다른 플랫폼에서는 패키지의 실행 파일에 `--editor`를 전달한다. OS 폴더 응답만 대체하고 앱 계측을 끈 상태에서 숫자 입력 중 ⌘/Ctrl+S 한 번으로 저장한다. 탭 이름과 분할을 바꾼 후 정상 종료하고 재실행해 두 높이와 파일을 대조한다. 이 시험에서는 상태 표시줄의 그래픽 API를 읽는다. 어댑터와 소프트웨어 여부는 위의 `test:project-acceptance`에서 검사한다.

나머지 시나리오와 격리 빌드도 개별 실행할 수 있다.

```sh
(
  set -e
  for t in responsive spatial docking nested composition tool-tabs residency tab-focus tab-drag group-focus linked-tabs palette drafts leave tools play position special signals source-tabs commands imports share group-share boundary; do
    npm --prefix packages/editor run "test:$t"
  done
  PRODUCTION=1 npm --prefix packages/editor run test:sample
  GL=1 npm --prefix packages/editor run test:production
  GL=1 PRODUCTION=1 npm --prefix packages/editor run test:residency
  EXTENDED=1 PRODUCTION=1 npm --prefix packages/editor run test:residency
  EXTENDED=1 GL=1 PRODUCTION=1 npm --prefix packages/editor run test:residency
)
```

`test:residency`는 기본 5개 탭, `EXTENDED=1`에서는 18개 탭을 순회한다. 오래 숨은 탭에 돌아와 같은 캔버스·시점·초안을 확인하고 편집을 적용한 뒤, 나머지 탭을 닫아 자원 수가 원래 수준으로 돌아오는지 검사한다.

Playwright는 임의의 로컬 포트와 임시 브라우저 프로필을 사용한다. 설치된 Chromium이나 macOS의 Google Chrome을 찾고 다른 환경에서는 `CHROMIUM_PATH`로 실행 파일을 지정할 수 있다. `NATIVE_GPU=1`은 브라우저 창을 띄우고 `GL=1`은 WebGL 2를 요청한다. `PRODUCTION=1`과 `test:production`은 직전에 빌드한 `dist/`가 필요하다. 실행별 `artifacts/editor/browser-*/`에 화면, 저장 파일, 환경과 계측값, 콘솔 기록이 남는다. Three.js 카운터는 렌더러가 추적한 할당만 집계한다.

`test:boundary`는 로컬 파일 사본으로 코어 소비자, 기본 Player, `@everlight/game-ui`와 의존 관계를 검사한다. Electron과 패키지 빌드 환경이 필요하다. [작업 공간 어댑터](src/model/workspace.ts)는 CLI 패키지의 설치 여부에 의존하지 않도록 순수 배치 소스를 직접 참조한다. CLI 호환용 파일은 다음처럼 독립적으로 검사한다.

```sh
node --import tsx --test packages/cli/tests/workspace.test.ts
node --import tsx packages/cli/src/main.ts inspect workspace \
  -f docs/features/spatial-editor/boreal.workspace.json \
  --workspace --selection scene=west-guard --json
```

설계와 검증의 기준은 [설계 헌법](../../rules/constitution/README.md), [개발 순서와 완료 기준](../../docs/features/spatial-editor/development.ko.md), [에디터 진행 기록](../../docs/features/spatial-editor/progress.ko.md)에 있다. Progressive JSON은 별도 검토 범위다.
