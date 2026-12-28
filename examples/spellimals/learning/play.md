# Spellimals · 첫 우두머리까지 추천을 바꿔 보기

[게임 준비](../README.md) · [조회와 적용 계약](../../../docs/features/reinforcement-learning-example/contract.ko.md#play) · [자동화 시험](browser.test.mjs)

**추천을 눌러도 전투는 시작되지 않는다.** 모델의 첫 카드와 대상을 확인하고, 원하는 동물로 바꾼 뒤 적용한다. 아침 무리가 네 번 선택하면 우두머리 전투에서 끝난다.

## 실행

[Python 준비](python/README.md)를 마치고 `npm --prefix examples/spellimals run learning -- artifacts/rl`로 훈련을 끝냈다면 다음 명령 하나로 추천을 시작한다. 출력된 `?learning=play` 주소를 연다.

```sh
npm --prefix examples/spellimals run learning:play -- artifacts/rl
```

### 직접 실행하거나 모델 없이 플레이하기

저장소 루트에서 게임 의존성을 준비한 뒤 `npm --prefix examples/spellimals run build`로 단일 파일을 만든다. Python이 없어도 `artifacts/spellimals/Spellimals.html`을 열고 주소 끝에 `?learning=play`를 붙이면 직접 선택과 기존 자동 선택을 쓸 수 있다. 일반 게임과 실험의 저장 키는 분리한다.

추천은 [과제 명세](spec.ts)와 [학습](python/train.py)의 같은 판본을 쓴다. 아래는 명세를 `artifacts/rl/spec`에, 학습 출력을 `artifacts/rl/run`에 둔 경우다. 가상환경을 활성화하고 별도 터미널 두 개에서 차례대로 실행한다. 첫 명령이 준비되면 `endpoint`와 모델 ID를 출력한다.

```sh
python examples/spellimals/learning/python/policy.py --port 5193 \
  --spec artifacts/rl/spec --bundle artifacts/rl/run/after
```

```sh
node --import tsx examples/spellimals/learning/proxy.mjs --port 5192 \
  --policy 127.0.0.1:5193 --spec artifacts/rl/spec --bundle artifacts/rl/run/after
```

출력의 `play` 주소를 연다. 예시는 `http://127.0.0.1:5192/?learning=play`다. 웹 호스트에 `--policy`, `--spec`, `--bundle`을 모두 생략하면 모델 없이 게임을 제공한다. 모델 판본이 바뀌면 Python과 웹 호스트를 재시작한다. 게임을 바꿨다면 명세와 HTML도 새로 만든다. 판본이 다른 HTML, 명세 또는 체크포인트의 추천은 거부된다.

## 확인할 장면

1. 시드 47341에서 **전투 시작**을 누른다. 전투를 끝까지 보거나 **결과 보기**로 같은 전투의 남은 틱을 계산한다. 첫 보상에는 새 친구, 삼중 분열, 대출력이 나온다. 첫 전투는 준비용이다.
2. **모델 · 추천 받기**를 누른다. 응답이 오면 카드와 대상을 함께 읽는다. **미리 보기**로 내 선택에 옮긴 뒤 다른 초상화나 카드를 누른다. 첫 카드 뒤에 더 뽑아야 하는 카드는 화살표 순서대로 자동 보충된다. 선택할 수 없는 대상은 해당 이유가 표시된다.
3. **선택 취소** 또는 **다시 요청**으로 전투를 진행하지 않고 다시 고른다. 응답이 2초를 넘기거나 연결이 끊기면 직접 선택할 수 있다. 이전 카드의 늦은 대상 지정은 현재 카드에 붙지 않는다.
4. **적용하고 다음 전투**를 누르면 한 번만 확정된다. 돌아온 화면의 점수는 이 선택 직후 전투에서 얻은 값이다. **자동과 모델의 첫 차이**는 같은 시드에서 처음 달라진 결정까지 재생한다. 두 갈래 모두 그 이후에는 각자의 손패에서 자동 선택한다. 네 번 모두 같으면 ‘차이 없음’으로 끝난다.
5. **47341 첫 선택 바꾸기**는 새 친구와 삼중 분열을 비교하는 독립 연습이다. 다음 전투의 승패가 바뀌어도 최종 결과가 다르다는 보장은 없다. 비교 뒤에도 직접 하던 여정은 그대로다.
6. 다섯 번째 전투 후 **경기 기록 저장**으로 JSON을 내려받는다. `steps`에서 추천·사람의 변경·자동 보충·다음 전투 보상을 확인한다. 다운로드 파일의 경로를 마지막 인자로 지정하면 원본 저널과 최종 판정을 검산할 수 있다.

```sh
node --import tsx examples/spellimals/learning/record.ts verify spellimals-play-47341-r5.json
```

일반 데모의 설정에서 저장하는 리플레이는 저널만 포함한다. 중간에 내려받은 기록은 진단용이다. 최종 검산에는 네 결정을 마친 경기 기록이 필요하다.

## 관전

학습 서버를 별도 실행한다. 웹 호스트에 `--spectator`를 추가하고, 학습 명령의 `--endpoint`에는 같은 서버의 환경 포트를 쓴다.

```sh
node --import tsx examples/spellimals/learning/server.mjs --port 5194 --spectator 5195
# 다른 터미널
node --import tsx examples/spellimals/learning/proxy.mjs --port 5196 \
  --spectator http://127.0.0.1:5195/learning/snapshot
```

출력의 `watch` 주소를 연다. 학습 명령에 `--endpoint 127.0.0.1:5194`를 붙이면 A~D 네 슬롯의 시드·세대·라운드·선택·결과가 갱신된다. 고른 한 경기만 해당 기록의 시작 상태에서 화면으로 재생한다. 이 화면은 최신 사본을 초당 최대 10회 조회한다. 느리면 중간 장면을 건너뛰므로 전체 실행 검산에는 호스트 기록을 쓴다. 관전을 닫아도 서버는 계속 실행된다. 각 터미널에서 Ctrl+C로 종료한다.

## P4 회귀 시험

Chrome과 WebGL 2가 필요하다. 기본 Chrome 이외의 경로는 `CHROMIUM_PATH`로 지정한다. 아래 마지막 명령은 모델 없이도 `--spec`과 `--bundle`을 모두 빼고 실행할 수 있다. 이 경우 실제 모델 추천은 검사하지 않는다.

```sh
node --import tsx --test examples/spellimals/learning/compare.test.ts examples/spellimals/learning/proxy.test.mjs
node --import tsx docs/features/reinforcement-learning-example/ui.probe.mjs --browser
PYTHON="$(command -v python)" node --import tsx examples/spellimals/learning/browser.test.mjs \
  --spec artifacts/rl/spec --bundle artifacts/rl/run/after
```

| 시험 | 03에서 대조한 범위 |
| --- | --- |
| P4-A | Chrome 159에서 동결 모델의 시드 47341 첫 추천 15는 대출력·식빵이었다. 곶감으로 바꿔 16으로 적용하니 추천 ID와 수정 여부가 남았다. 취소·조회만으로 확정된 건수는 0이었다. 별도 응답 시험에서 유효한 0과 누락·금지를 구분했다. |
| P4-B | 같은 라운드의 카드 변경, 지연·역순 응답, 연결 실패, 시간 초과, 새 게임과 새로고침을 브라우저에서 시험했다. 더블클릭은 확정 한 건이었다. 느린 네 슬롯 관전 중과 탭 종료 후의 총 8전이를 별도 직렬 실행과 대조했다. |
| P4-C | 첫 삼중 분열·식빵과 대출력·식빵 뒤 두 번째 전투가 각각 1,413틱과 1,393틱에 패배했다. 두 갈래 모두 최종 패배했다. 연습 경기에서 새 친구를 고르면 두 번째 전투가 1,126틱에 승리했다. 네 번 동일한 경로와 마지막에만 갈리는 경로도 독립 시험했다. |

실제 모델 요청과 의도적으로 지연·변조한 브라우저 응답 시험은 분리한다. 위 결과는 연결 시험 모델 한 판본의 확인값이다. 추천의 우열이나 참여자의 사용성을 판정하는 자료로 쓰지 않는다.
