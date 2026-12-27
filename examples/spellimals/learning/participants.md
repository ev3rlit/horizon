# 개발자와 플레이어가 막히는 지점 기록하기

[Spellimals 사용성 시험](../../../docs/features/reinforcement-learning-example/development.ko.md#usability)은 예제를 작성하지 않은 개발자 3명과 별도 플레이어 3명이 대상이다. 첫 이식 비용과 모델의 승수는 따로 기록한다. 아래 명령은 저장소 루트에서 실행한다. 새 파일 이름을 사용하고 폴더를 옮길 때는 원본을 보관한다.

```sh
node examples/spellimals/learning/participants.mjs --template > participants.json
node examples/spellimals/learning/participants.mjs participants.json
node --test examples/spellimals/learning/participants.test.mjs
```

빈 기록지에서는 두 역할 모두 **미측정**, 성공 0명이다. `revision`에 고정한 코드와 모델 판본을, `setup`에 장치·Node·Python·설치 캐시·안내서와 각 역할의 시작 상태를 쓴다. 조건이 달라지면 새 기록지를 만든다. 실제 시험은 05에서 진행한다.

## 진행자용 기록지

- 이름이나 연락처 대신 서로 다른 익명 ID를 쓴다. 한 사람의 제출과 재시도를 같은 행에 모은다. 참가한 사람은 `source`를 `participant`로 바꾸고, 결석한 자리는 `absent`로 둔다. 예행 자료는 `synthetic`, 작성자 시연은 `author`, 자동 조작은 `automation`으로 명시한다.
- 첫 안내를 읽을 때 단조 시계를 시작한다. 완료하거나 제한 시간이 됐을 때까지 총 `elapsedMs`를 기록한다. 설치와 계산 대기는 각각 `installWaitMs`, `computeWaitMs`에 겹치지 않게 쓰며 총시간에도 포함한다.
- `events`에 시간순으로 관찰을 추가한다. 예를 들어 `{"atMs":12000,"kind":"error","note":"실행 명령과 첫 오류 메시지"}`처럼 시작 후 밀리초·종류·근거를 쓴다. `lookup`은 살펴본 파일, `term`은 막힌 용어, `retry`는 재시도, `wrongChoice`는 오선택, `help`는 도움 한 번, `timeout`은 시간 초과에 사용한다. 로그·화면·수정 파일 등의 근거에서 개인정보는 가린다.
- 아래 과제의 성공 사건은 실제로 확인한 경우에만 기록한다. 수행하지 못한 항목은 빈 채로 남긴다. 설명 과제의 `note`에는 참가자의 답변과 경기 기록을 대조한 결과를 적는다. 도구는 진행자의 관찰과 판정을 집계한다.

### 개발자 과제 · 45분

같은 시작 사본과 [예제 안내](../README.md)를 제공한다. 관측·행동·보상·종료를 연결하는 부분은 참가자가 직접 완성한다.

| 요청할 작업 | 성공 사건 |
| --- | --- |
| 설치 후 첫 경기를 실행하고 공개 관측, 첫 카드와 대상, 다음 전투 보상, 최종 종료를 연결한다. | `install`, `firstGame`, `observe`, `action`, `reward`, `termination` |
| 첫 배치를 보내고 네 월드에서 학습한다. 가중치 변화를 확인한 뒤 새 프로세스에서 모델을 다시 읽는다. | `firstBatch`, `train4`, `weightUpdate`, `reload` |
| 최초 차이를 찾고 한 장을 바꾼다. 허용 대상과 다음 전투에 귀속된 보상을 설명한다. | `difference`, `change`, `target`, `nextReward` |
| 중간 점수만 없애고 47341의 두 기록을 재채점한다. 제출본을 새 사본에서 다시 실행한다. | `rescore`, `reproduce` |

`scores`에는 첫 8과 첫 0 경로 순으로 재채점한 두 수를 쓴다. 목표는 `[-1, -1]`이다. 검사 전에는 `null`을 유지한다. 중간 점수를 바꾸는 과정에서 전투·전송·학습기를 고친 건수는 각각 `edits.battle`, `edits.transport`, `edits.trainer`에 입력한다.

### 플레이어 과제 · 10분

같은 시드와 동결 모델의 보상 화면을 제공한다. 추천 카드와 대상 확인(`recommend`), 허용 대상 설명(`target`), 직접 변경과 적용(`change`), 처음 달라진 선택·보상 설명(`difference`), 다음 전투 결과 설명(`nextBattle`)을 확인한다. 두 번 적용된 횟수는 `duplicateApplications`, 원래 기록의 손상 여부는 `originalDamaged`에 남긴다.

## 판정 읽기

`actual`은 사람의 실측, `rehearsal`은 합성 자료의 대조 결과다. 작성자·자동화·미참여는 `excluded`에 표시한다. 역할별로 0명은 미측정, 1~2명은 판정 보류다. 세 명 중 두 명 이상이 **같은 제출에서 모든 과제를 시간 안에 도움 없이 완료**해야 한다. 금지된 수정이나 중복 적용, 원본 손상은 해당 역할 전체에서 0건이어야 한다. 도움과 시간 초과도 분모에 남는다. `results`에서 각 사람의 마지막 성공, 빠진 과제, 도움, 첫 오류와 대기 시간을 대조한다.
