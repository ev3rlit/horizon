# P3 전체·부분 계산 재생과 첫 차이 찾기

[2회차 Ultra](prompt.ko.md#2회차-ultra) · [비교 기준](p3-comparison.ko.md) · [게시 9건](p3-publication.ko.md#아홉-가지-판정) · [03 통합 구현](prompt.ko.md#03-ultra-통합-구현)

**2026-12-27 · [전체와 부분 계산 60건 일치](verification/p34/partial.json).** 아래의 마지막 명령은 부분 계산 후보와 전체 기준을 별도 프로세스에서 실행한다. 원본 복원, GLB, 장치 기능 확인과 04 전용 명령은 [통합 재생](p34-replay.ko.md)에 있다.

**2026-12-26 · CPU 기준.** 각 편집에서 현재 원본과 승인된 입력 전체를 새로 열어 계산한다. 외부에서 가져온 계산 결과를 비교할 수 있다. 이번 검증에서는 서로 독립적인 프로세스 두 개가 전체 계산을 재생했다. [부분 계산 후보](architecture.ko.md#전체-계산과-부분-계산의-경계)는 이후 03에서 연결했다.

## 같은 입력으로 60건 비교하기

저장소 루트의 Node.js 24.18.0과 설치된 의존성을 사용한다. 브라우저를 열지 않는다.

```sh
node --import tsx --test tests/modeling-p3-*.test.ts
node --import tsx examples/procedural-modeling/p3-updates.ts
node --import tsx examples/procedural-modeling/p3-publication.ts
node --import tsx examples/procedural-modeling/p3-replay.ts --partial | node --import tsx examples/procedural-modeling/p3-replay.ts --compare /dev/stdin
```

마지막 명령은 macOS에서 `{"matches":60}`을 출력했다. [재생기](../../../examples/procedural-modeling/p3-replay.ts)의 `--full`은 편집마다 JSON 한 줄을 쓴다. 다른 프로세스의 `--compare`는 같은 순서로 전체 계산을 다시 실행하면서 표준 입력 또는 지정한 JSONL 파일의 각 행을 검사한다. 후보 파일을 보관한 경우 `/dev/stdin` 대신 그 파일을 지정한다. 기준과 후보 중 어느 쪽이든 입력이 없거나 서로 다르면 `deferred`다. 첫 차이는 `different`와 범위·요청·출력 경로·단위·허용 오차·기대값·실제값으로 보고한다. 보류·차이·잘못된 행·남는 행은 종료 코드가 0이 아니다.

[고정 편집 순서](verification/p3-reference.mts)에서 변경 필드와 값만 적용한다. `expected`는 계산 후의 별도 대조에 쓴다. 입력마다 [기존 원본 평가, 조립, 메시 전개](../../../examples/procedural-modeling/p3-assets.ts)를 수행한다.

| 에셋 | 관측한 전체 결과 | 별도 불량 입력 |
| --- | --- | --- |
| B04 | 32 × 32개 배치에 원형 1개를 공유한다. `p15_15`만 0.3 m로 돌출하면 공통 원형과 파생 원형이 하나씩이다. 나머지 1,023개의 장소와 자세가 같다. 폭 8 m 변경은 두 원형 모두에 적용된다. | [공통 원형을 별도 복제한 결과](../../../tests/modeling-p3-comparison.test.ts)에서도 코너 UV와 부모 키 한 건의 변경을 검출한다. |
| B05 | 선체·장갑판·엔진·방열기·조종석을 배치한다. 부착 4쌍의 오차는 0이고 엔진과 조종석의 외접 원기둥 간극은 0.25 m다. 후보 셋 중 하나가 `detail-zone`에 남는다. | [조종석 누락·간극 미달·간섭·부착점 불일치](../../../tests/modeling-p3-assets.test.ts)의 오류가 다르다. 배치 대상과 필수 장식 영역이 비면 각각 `placement`와 `detail-zone`을 보고한다. |

## 공개 비교기

[모델링 API](../../../packages/engine/src/modeling/comparison.ts)는 `Result`로 검사 결과를 돌려준다.

1. `readModelInputs(cut, snapshot)`은 생산자가 하나의 시점에서 확보한 데이터 사본을 읽는다. 호출자가 해당 사본에 대한 접근을 허가하고 내용을 보증한다. 모든 `Stamp.source`는 `values` 안의 경로다. 같은 시계·시점·소유 범위에 속해야 하며 생산자가 보낸 묶음과 요청이 정확히 일치해야 한다. 소스별 버전은 서로 다를 수 있다. 승인된 사본이나 경로가 없으면 성공 값이 `undefined`이므로 전체 계산을 보류한다.
2. `observeModel(input, parts, facts)`는 닫힌 입체를 검사하고 방향, 면적, 부피, 코너, 속성, 부모, 변환을 기록한다. 공유 형상은 한 번만 저장한다. `facts`에는 선택 키, 출처, 버전, 진단처럼 순서와 값이 같은지 볼 항목을 `exact`로 넣는다. 길이·면적·부피·각·정규화 성분은 각 단위의 수치 목록을 쓴다. 호출자는 전체와 부분에 동일한 관측 지점을 연결한다.
3. `compareModelEvaluations(full, candidate)`는 입력 내용, 시드, 정의, 에셋, 정밀도와 품질을 대조한 뒤 순서대로 첫 차이를 찾는다. 형상 공유 방식이 달라도 각 배치가 가리키는 값이 같아야 한다. [최소 단위 시험](../../../tests/modeling-p3-comparison.test.ts)에는 후보가 이전 값 2를 최신 판으로 표시한 경우와 비유한 값, 입력 부족, 같은 개수의 다른 키가 들어 있다.

## 게시 9건의 관측 범위

[게시 시험](../../../tests/modeling-p3-publication.test.ts)과 위 비교기·에셋 시험을 합쳐 16건이 통과했다.

| 번호 | 입력과 확인한 결과 |
| --- | --- |
| 1 | [역할을 세는 한 표](../../../examples/procedural-modeling/p3-updates.ts)는 증분 집계로 6 → 6 또는 6 → 5다. 혼합 경로는 두 번 모두 2 → 2였다. 전체 계산은 2 → 3이고 첫 차이 `facts.width[0]`를 검출했다. 03은 같은 개수에서 실제 면 키가 바뀌는 세 번째 시점을 추가했다. [문서 시험](../../../tests/modeling-document.test.ts)에서 승인된 입력으로 다시 계산하고 18/6에 2를 제출하면 `model.inputValue`로 거부한다. |
| 2 | `roof`의 축 +Y → +X에서 고정 선택은 `model.retargeted`다. 조건 선택은 +X 한 면이며 이전 키와 구별된다. |
| 3 | 색을 바꿔도 형상과 면 대응·배치가 같고 표면 색만 달라졌다. 03의 두 장치에서 지정한 색 편집의 기하 버퍼 쓰기는 0바이트다. |
| 4 | 별도 세대에서 문서를 열었다. 두 번째 작성자의 오래된 요청은 거부되고 다른 쪽의 판과 복원 이력은 유지됐다. |
| 5 | [두 작업을 역순으로 완료](../../../examples/procedural-modeling/p3-publication.ts)하면 9만 게시된다. 8은 한 번 폐기되고 중복 완료는 `execution.staleCompletion`이다. |
| 6 | 9가 잘못된 폭이면 `schema.invalid`와 초안 9가 남고 평가와 표시 후보는 7이다. |
| 7 | 장치 준비 실패를 Context 로더에 주입했다. 평가 9와 표시 후보 7이 구분된다. |
| 8 | 임시 디렉터리에서 [CLI 파일 호스트](../../../packages/cli/src/node.ts)의 검사 후 외부 변경을 넣었다. 저장은 `revision.conflict`로 실패하고 실제 파일과 진단 속 현재 버전이 일치한다. 임시 파일은 종료 시 정리한다. |
| 9 | 취소·닫기 후 세대 2에서 다시 열면 이전 티켓의 완료는 `execution.closed`다. 프레임 대여 반납 전에는 이전 자원이 살아 있고 마지막 반납 이후 한 번만 해제된다. |

5~9번의 `submitted`에는 Execution 입력과 티켓, `published`와 `dropped`에는 요청 번호, `released`에는 Context가 반납한 자원이 들어 있다. `writes`는 [ScenePack](../../../packages/rendering/src/scene/pack.ts)이 요청한 대상과 바이트다. `view`는 CPU에서 준비한 표시 후보의 요청 번호다. 실제 화면 확인 시각과 [장치 쓰기](../../../packages/rendering/src/host/uploads.ts#L59)는 아직 관측하지 않았다.

**초기 대조군과 통합 결과.** [P0 입력](../../../examples/procedural-modeling/verify-inputs.ts)의 GLB를 읽어 파일 삼각형 키와 이력·추가 UV 손실을 확인했다. 상세 메시 이외의 LOD를 직접 선택하면 `model.selectionLevel`이다. 03에서 B04·B05 내보내기와 재입력, 상세 재선택, 실제 편집기·도구 통합과 부분 계산을 [추가 검증했다](progress.ko.md#03-ultra-통합-구현). CPU 60건의 대조는 [04의 120쌍](development.ko.md#p3-측정) 측정 횟수에 포함하지 않는다.
