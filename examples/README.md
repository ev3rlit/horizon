# Everlight로 만든 세 게임

저장소 루트에서 Node.js 24와 `npm ci`로 준비합니다. 각 게임은 독립적으로 실행됩니다. 게임에 따라 아래 명령 하나를 골라 실행한 뒤 제목 옆의 주소를 여세요.

| 작품 | 개발 서버 | 첫 행동과 목표 |
| --- | --- | --- |
| [여우숲 수호전 · Foxglove](foxglove/README.md) · [5186](http://127.0.0.1:5186/) | `npm --prefix examples/foxglove run dev` | WASD, 방향키 또는 드래그로 보석을 모으세요. Space로 돌진하고 1~3으로 축복을 골라 다섯 번째 웨이브의 고목 파수꾼을 쓰러뜨리세요. |
| [소금등대 · Saltwake](saltwake/README.md) · [5187](http://127.0.0.1:5187/) | `npm --prefix examples/saltwake run dev` | 황금빛 +나 1~8로 포대를 놓고 P로 밀물을 맞으세요. Q와 E로 북쪽과 남쪽 물길을 되돌려 다섯 번의 밀물에서 등대를 지키세요. |
| [접힌 달 · Inkfold](inkfold/README.md) · [5188](http://127.0.0.1:5188/) | `npm --prefix examples/inkfold run dev` | Q와 E로 종이를 접어 붉은 공격 자국에 적을 올리세요. 이웃 칸이나 적을 누르면 한 수를 미리 봅니다. 길마다 부적 하나를 골라 다섯 고개를 넘으세요. |

세 게임 모두 마우스와 터치로 조작할 수 있습니다. 여우숲 수호전에는 WebGL 2가 필요합니다. 소리와 동작을 줄여도 위험 표시와 행동 결과는 화면에 남습니다.

## 서버 없이 플레이하기

원하는 작품만 빌드한 뒤 해당 HTML 한 파일을 브라우저로 여세요. 정적 사이트용 `index.html`과 구분하세요.

| 빌드 | 단일 파일 |
| --- | --- |
| `npm --prefix examples/foxglove run build` | `artifacts/foxglove/Foxglove.html` |
| `npm --prefix examples/saltwake run build` | `artifacts/saltwake/Saltwake.html` |
| `npm --prefix examples/inkfold run build` | `artifacts/inkfold/Inkfold.html` |

빌드 위치는 `GAME_OUT`에 폴더의 절대 경로를 지정해 변경할 수 있습니다. 각 게임의 라이선스는 단일 HTML에 포함되며 사이트용 폴더에도 `THIRD-PARTY-NOTICES.txt`로 생성됩니다.

저장은 각 작품에서 직접 합니다. 여우숲 수호전은 일시정지나 축복 선택 중에, 소금등대와 접힌 달은 화면 위의 저장 버튼으로 기록합니다. 작품마다 브라우저의 저장 공간을 따로 씁니다. 이어서 하려면 같은 브라우저 프로필에서 같은 파일 경로나 서버 주소를 여세요. 비공개 모드나 브라우저의 로컬 파일 정책에 따라 저장이 제한될 수 있습니다.

## 실행 결과를 확인하는 방법

공통 어빌리티 작성 API는 [불사조의 심판과 파생 능력](phoenix/ritual.ts)에서 볼 수 있습니다. 루트에서 `node --import tsx examples/phoenix/demo.ts`로 피격·침묵·완주를 비교하세요. [작성 안내](../docs/gameplay.ko.md#불사조의-심판-작성하기)에는 설치한 패키지로 실행하는 코드가 있습니다.

예를 들어 접힌 달은 아래와 같이 검사합니다. 경로의 `inkfold`를 `foxglove`, `saltwake`로 바꿔 각각 검사할 수 있습니다.

```sh
npm --prefix examples/inkfold test
npm --prefix examples/inkfold run build
npm --prefix examples/inkfold run smoke
npm --prefix examples/inkfold run playtest
npm --prefix examples/inkfold run balance
npm --prefix examples/inkfold run restores
```

- `test`는 규칙과 저장, `balance`는 여러 시드에서 선택에 따른 진행과 승패를 비교합니다.
- `restores`는 같은 입력을 두 실행기에 보내며 한쪽만 저장하고 새로 엽니다. 각 작품에서 24개 시드로 전투와 선택, 단발 연출의 재생 여부를 대조합니다. 여우숲은 941, 소금등대는 973, 접힌 달은 1317에서 시작합니다. 한 번의 실패를 재현하려면 첫 시드와 횟수를 지정하세요. 예를 들어 `npm --prefix examples/inkfold run restores -- 1317 1`은 1317번 여정만 검사합니다.
- `smoke`는 브라우저에서 입력과 화면을 검사합니다. 여우숲 수호전의 고정 시점 검사에는 개발 서버와 셰이더 검사가 포함됩니다.
- `playtest`는 새 Chrome 프로필을 오프라인으로 열고 단일 HTML에서 실제 키, 마우스, 터치로 진행합니다. 긴 여정에는 빠른 화면 시계를 씁니다. 실제 속도의 반응 시간 측정과 영상·게임 소리 녹화는 서로 다른 실행으로 나눕니다. 여우숲 수호전의 정상 속도 계측은 `npm --prefix examples/foxglove run playtest -- --measure`로 실행하세요.
- Chrome을 자동으로 찾지 못하면 `CHROMIUM_PATH`에 브라우저 실행 파일 경로를 지정하세요. 녹화에는 `ffmpeg`가 필요합니다. 실행 기록은 `artifacts/<작품명>-runs/`의 실행별 폴더에 남습니다. `GAME_HTML`과 `GAME_OUTPUT`으로 검사할 파일과 기록 경로를 따로 정할 수 있습니다.
- `npm --prefix examples/inkfold run playtest -- --restarts=30`은 한 탭을 유지한 채 결말과 재도전을 30번 반복합니다. 세 작품 모두 같은 옵션을 받습니다. 각 재시작에서 초기 상태와 음원 종료를 확인하고 `cycles.json`에 GC 후 힙 크기, DOM과 수신기 수를 기록합니다. 첫 회, 5회마다, 마지막에는 캔버스·음향·WebGL 객체 수도 남깁니다. 브라우저가 공개하는 자바스크립트 객체 수로 GPU 메모리 사용량은 알 수 없습니다.
- `npm --prefix examples/inkfold run playtest -- --journey`는 새 프로필에서 첫 조작부터 승리까지 실제 속도로 플레이합니다. 경로만 바꾸면 다른 두 작품에도 적용됩니다. `journey.mp4`에 화면과 게임 음향을, `journey.json`과 `inputs.json`에 시간과 입력을 남깁니다. `ffmpeg`가 필요하며 녹화 중의 프레임 시간은 성능 비교에서 제외합니다. 프레임과 입력 시점에 따라 실시간 전투의 세부 결과는 달라질 수 있습니다.
