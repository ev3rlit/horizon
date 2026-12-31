# Everlight로 만든 게임

**3D RTS · [DESK WAR](deskwar/README.md)** — `npm --prefix examples/deskwar run dev` 후 [5192](http://127.0.0.1:5192/)에서 실행합니다. 아군을 드래그하고 적색 본부를 우클릭하세요. 단일 HTML은 `npm --prefix examples/deskwar run build`로 `artifacts/deskwar/DeskWar.html`에 만듭니다.

**바로 플레이** · [기린 대회전](giraffe-spin/index.html) · [Everlight UI Demo](uidemo/UIDemo.html) · [여우숲 수호전](foxglove/Foxglove.html) · [소금등대](saltwake/Saltwake.html) · [접힌 달](inkfold/Inkfold.html) · [도토리 원정대](mossmarch/Mossmarch.html) · [Spellimals](spellimals/Spellimals.html)

원하는 HTML 파일을 내려받아 브라우저에서 여세요. 그림과 소리, 필요한 글꼴과 이용 허락문을 담아 네트워크 연결 없이 실행됩니다. [기린 대회전](giraffe-spin/play.ko.md)은 `index.html` 자체가 배포본입니다. 다른 예제의 `index.html`은 개발용 진입점입니다.

소스에서 실행하려면 저장소 루트에서 Node.js 24와 `npm ci`로 준비합니다. 게임에 따라 아래 명령 하나를 골라 실행한 뒤 제목 옆의 주소를 여세요.

| 작품 | 개발 서버 | 첫 행동과 목표 |
| --- | --- | --- |
| [Everlight UI Demo](uidemo/README.md) · [5190](http://127.0.0.1:5190/) | `npm --prefix examples/uidemo ci` 후 `npm --prefix examples/uidemo run dev` | 우편 열차의 대원 세 명을 편성하고 잉크를 구해 원래 육성 화면으로 돌아오세요. |
| [여우숲 수호전 · Foxglove](foxglove/README.md) · [5186](http://127.0.0.1:5186/) | `npm --prefix examples/foxglove run dev` | WASD, 방향키 또는 드래그로 보석을 모으세요. Space로 돌진하고 1~3으로 축복을 골라 다섯 번째 웨이브의 고목 파수꾼을 쓰러뜨리세요. |
| [소금등대 · Saltwake](saltwake/README.md) · [5187](http://127.0.0.1:5187/) | `npm --prefix examples/saltwake run dev` | 황금빛 +나 1~8로 포대를 놓고 P로 밀물을 맞으세요. Q와 E로 북쪽과 남쪽 물길을 되돌려 다섯 번의 밀물에서 등대를 지키세요. |
| [접힌 달 · Inkfold](inkfold/README.md) · [5188](http://127.0.0.1:5188/) | `npm --prefix examples/inkfold run dev` | Q와 E로 종이를 접어 붉은 공격 자국에 적을 올리세요. 이웃 칸이나 적을 누르면 한 수를 미리 봅니다. 길마다 부적 하나를 골라 다섯 고개를 넘으세요. |
| [도토리 원정대 · Mossmarch](mossmarch/README.md) · [5189](http://127.0.0.1:5189/) | `npm --prefix examples/mossmarch run dev` | 세로 화면에서 길과 병사 카드를 누르세요. 스스로 싸우는 병사들을 집결시켜 두 다리를 차지하고 붉은 성을 무너뜨리세요. |
| [들판의 마법 전쟁 · Spellimals](spellimals/README.md) · [5191](http://127.0.0.1:5191/) | `npm --prefix examples/spellimals run dev` | 평화로운 들판에서 동물 세 마리로 3D 자동 전투를 시작하세요. 성장 카드로 새 친구를 맞거나 마법을 합성해 다섯 라운드마다 나타나는 우두머리에게 도전하세요. |

[두 월드와 8 Hz 하늘](rendering/execution/compare.ts)은 `npm run sample:execution`으로 실행합니다. 같은 전투를 화면 없이 진행한 뒤 여러 프레임 속도와 카메라 순서로 재생해 결과를 대조합니다. [실행 가이드](../docs/guides/language/execution.ko.md)에 조건별 명령이 있습니다.

[TALUS 픽업트럭](../docs/features/procedural-modeling/pickup.ko.md)은 `npm run play:pickup` 후 [4178](http://127.0.0.1:4178/)에서 엽니다. 후방 ¾ 시점에서 **적재함 길이**를 늘리고, 바퀴와 테일게이트가 어떻게 따라가는지 살펴보세요. `npm run pack:pickup`은 서버 없이 열 수 있는 `artifacts/pickup/standalone/Pickup.html`을 만듭니다.

[그래픽 갤러리](../docs/features/graphics/v1/demos/showcase.ko.md)는 `npm run demo:graphics`로 실행합니다. [장면 목록](http://127.0.0.1:5198/rendering/demos/)의 렌더링 비교에서 [D25 거대 구조물](http://127.0.0.1:5198/rendering/demos/?d=D25)과 [D26 검은 사막](http://127.0.0.1:5198/rendering/demos/?d=D26)을 선택할 수 있습니다.

[렌더링 예제](rendering/viewer/index.html)는 `npm run demo:rendering`으로 실행하고 [5192](http://127.0.0.1:5192/)에서 엽니다. 장면과 WebGPU·WebGL 2, 카메라, 디버그 뷰를 골라 패스별 GPU 시간을 볼 수 있습니다.

> **주의:** 렌더링 예제는 개발 중이며 뷰어를 브라우저에서 열어 확인한 적이 없습니다. 개발 중 GPU가 멈춰 컴퓨터를 재부팅한 일이 있었고, 원인은 아직 모릅니다. 저장하지 않은 작업을 먼저 저장하고, 유력한 원인인 `physical/night` 장면은 열지 마세요. [자세한 기록](../docs/features/rendering/v1/progress.ko.md#gpu-멈춤)

[Everlight Studio](studio/README.md)는 게임이 아니라 예전 실시간 렌더링 데모와 월드를 보관하는 폴더입니다.

여섯 게임 모두 마우스와 터치로 조작할 수 있습니다. 여우숲 수호전과 Spellimals에는 WebGL 2가 필요합니다. 소리와 동작을 줄여도 위험 표시와 행동 결과는 화면에 남습니다.

## 단일 파일 다시 만들기

원하는 작품을 빌드한 뒤 표의 HTML 파일을 같은 이름으로 해당 예제 폴더에 복사합니다. 예를 들어 `cp artifacts/mossmarch/Mossmarch.html examples/mossmarch/`로 도토리 원정대의 번들을 갱신합니다.

| 빌드 | 단일 파일 |
| --- | --- |
| `npm --prefix examples/uidemo run build` | `artifacts/uidemo/UIDemo.html` |
| `npm --prefix examples/foxglove run build` | `artifacts/foxglove/Foxglove.html` |
| `npm --prefix examples/saltwake run build` | `artifacts/saltwake/Saltwake.html` |
| `npm --prefix examples/inkfold run build` | `artifacts/inkfold/Inkfold.html` |
| `npm --prefix examples/mossmarch run build` | `artifacts/mossmarch/Mossmarch.html` |
| `npm --prefix examples/spellimals run build` | `artifacts/spellimals/Spellimals.html` |

빌드 위치는 `GAME_OUT`에 폴더의 절대 경로를 지정해 변경할 수 있습니다. 각 게임의 라이선스는 단일 HTML에 포함되며 사이트용 폴더에도 `THIRD-PARTY-NOTICES.txt`로 생성됩니다.

여우숲 수호전은 일시정지나 축복 선택 중에, 소금등대와 접힌 달은 화면 위의 저장 버튼으로 기록합니다. 도토리 원정대는 일시 정지 메뉴에서 저장할 수 있고, 탭을 떠나면 자동으로 저장을 시도합니다. Spellimals는 전투 전환과 카드 선택, 일시정지, 탭 이탈 시 자동으로 저장하며 설정에서 리플레이를 내보낼 수 있습니다. 작품마다 브라우저의 저장 공간을 따로 씁니다. 이어서 하려면 같은 브라우저 프로필에서 같은 파일 경로나 서버 주소를 여세요. 비공개 모드나 브라우저의 로컬 파일 정책에 따라 저장이 제한될 수 있습니다.

## 실행 결과를 확인하는 방법

공통 어빌리티 작성 API는 [불사조의 심판과 파생 능력](phoenix/ritual.ts)에서 볼 수 있습니다. 루트에서 `node --import tsx examples/phoenix/demo.ts`로 피격·침묵·완주를 비교하세요. [작성 안내](../docs/guides/gameplay/gameplay.ko.md#불사조의-심판-작성하기)에는 설치한 패키지로 실행하는 코드가 있습니다.

[Spellimals 검사 방법](spellimals/README.md#검증)에는 독립 전장 여섯 개의 자동 대전, 중단 전후의 복원 대조, 리플레이 재계산과 30분 연속 관전 명령이 있습니다.

예를 들어 접힌 달은 아래와 같이 검사합니다. 경로의 `inkfold`를 `foxglove`, `saltwake`, `mossmarch`로 바꿔 각각 검사할 수 있습니다.

```sh
npm --prefix examples/inkfold test
npm --prefix examples/inkfold run build
npm --prefix examples/inkfold run smoke
npm --prefix examples/inkfold run playtest
npm --prefix examples/inkfold run balance
npm --prefix examples/inkfold run restores
```

- `test`는 규칙과 저장, `balance`는 여러 시드에서 선택에 따른 진행과 승패를 비교합니다.
- `restores`는 같은 입력을 두 실행기에 보내며 한쪽만 저장하고 새로 엽니다. 각 작품에서 24개 시드로 전투와 선택, 단발 연출의 재생 여부를 대조합니다. 여우숲은 941, 소금등대는 973, 접힌 달은 1317, 도토리 원정대는 41에서 시작합니다. 한 번의 실패를 재현하려면 첫 시드와 횟수를 지정하세요. 예를 들어 `npm --prefix examples/inkfold run restores -- 1317 1`은 1317번 여정만 검사합니다.
- `smoke`는 브라우저에서 입력과 화면을 검사합니다. 여우숲 수호전의 고정 시점 검사에는 개발 서버와 셰이더 검사가 포함됩니다.
- `playtest`는 새 Chrome 프로필을 오프라인으로 열고 단일 HTML에서 실제 키, 마우스, 터치로 진행합니다. 긴 여정에는 빠른 화면 시계를 씁니다. 실제 속도의 반응 시간 측정과 영상·게임 소리 녹화는 서로 다른 실행으로 나눕니다. 여우숲 수호전의 정상 속도 계측은 `npm --prefix examples/foxglove run playtest -- --measure`로 실행하세요.
- Chrome을 자동으로 찾지 못하면 `CHROMIUM_PATH`에 브라우저 실행 파일 경로를 지정하세요. 녹화에는 `ffmpeg`가 필요합니다. 실행 기록은 `artifacts/<작품명>-runs/`의 실행별 폴더에 남습니다. `GAME_HTML`과 `GAME_OUTPUT`으로 검사할 파일과 기록 경로를 따로 정할 수 있습니다.
- `npm --prefix examples/inkfold run playtest -- --restarts=30`은 한 탭을 유지한 채 결말과 재도전을 30번 반복합니다. 네 작품 모두 같은 옵션을 받습니다. 각 재시작에서 초기 상태와 음원 종료를 확인하고 `cycles.json`에 GC 후 힙 크기, DOM과 수신기 수를 기록합니다. 첫 회, 5회마다, 마지막에는 캔버스·음향·WebGL 객체 수도 남깁니다. 브라우저가 공개하는 자바스크립트 객체 수로 GPU 메모리 사용량은 알 수 없습니다.
- `npm --prefix examples/inkfold run playtest -- --journey`는 새 프로필에서 첫 조작부터 승리까지 실제 속도로 플레이합니다. 경로만 바꾸면 다른 세 작품에도 적용됩니다. `journey.mp4`에 화면과 게임 음향을, `journey.json`과 `inputs.json`에 시간과 입력을 남깁니다. `ffmpeg`가 필요하며 녹화 중의 프레임 시간은 성능 비교에서 제외합니다. 프레임과 입력 시점에 따라 실시간 전투의 세부 결과는 달라질 수 있습니다.

## 전환 전 저장본과 비교하기

[여우숲](foxglove/combat.ts), [소금등대](saltwake/content.ts), [접힌 달](inkfold/paper.ts)의 전투 선언을 `spells`로 옮기기 직전 커밋은 `2c904438`입니다. 같은 작업본에서 두 게임을 생성하면 양쪽에 같은 회귀가 있을 수 있습니다. `EVERLIGHT_BASELINE`에 신뢰할 수 있는 별도 체크아웃의 절대 경로를 지정하면 그쪽 엔진과 게임으로 대조군을 실행합니다. 각 복원 직전에 두 JSON 상태 전체를 비교하고, 새 실행기에 **이전 게임이 만든 저장본**을 넣어 같은 명령을 계속 보냅니다. 저장 포맷이나 다른 게임 규칙도 바뀐 작업본이라면 양쪽에 그 변경을 똑같이 적용하세요.

아래 명령은 커밋된 두 버전을 임시 폴더에서 비교합니다. 게임별 `node_modules`에 다른 버전의 엔진이 설치되어 있거나 작업 중인 파일이 있어도 두 버전이 서로 섞이지 않습니다.

```sh
set -eu
before=$(mktemp -d)
after=$(mktemp -d)
git archive 2c904438 | tar -x -C "$before"
git archive HEAD | tar -x -C "$after"
for copy in "$before" "$after"; do
  (cd "$copy" && npm ci)
  for title in saltwake inkfold; do
    npm --prefix "$copy/examples/$title" run prepare-engine
  done
done
for title in foxglove saltwake inkfold; do
  (cd "$before" && npm --silent --prefix "examples/$title" run balance) > "$before/$title.json"
  (cd "$after" && npm --silent --prefix "examples/$title" run balance) > "$after/$title.json"
  diff -u "$before/$title.json" "$after/$title.json"
  EVERLIGHT_BASELINE="$before" npm --prefix "$after/examples/$title" run restores
done
```

`balance` 비교는 고정된 지휘 방식에 따른 최종 수치를, `restores`는 도중의 효과, 시각, 난수와 선택까지 확인합니다. 출력의 `checks`는 상태 대조 횟수입니다. 한 번의 복원 앞뒤로 여러 번 대조할 수 있습니다. 도토리 원정대는 이 커밋 이후의 신작이므로 기본 `restores`로 중단하지 않은 실행과 대조합니다.
