# P2 복도 재생과 실기 인계

[2회차 검증 기록](progress.ko.md#2회차-ultra) · [3회차 프롬프트](prompt.ko.md#3회차-persistent) · [표본과 오차 기준](p2-sampling.ko.md) · [공개 API 사용 예](../../guides/presentation/modeling.ko.md#한-면을-칠하고-같은-부품을-반복-배치하기)

**[3회차 실기 4/4회 완료](progress.ko.md#p2-04-실기-결과) · 남은 횟수 0회.** 두 API에서 총 256개 표본을 확인했다. [복도 8개 구성](verification/p2/frames.jsonl)과 [CPU 128개 표본](verification/p2/cpu.jsonl)은 2회차 기준이다. [원자료 확인](#실기-원자료-확인하기)은 브라우저나 GPU를 사용하지 않는다.

## 브라우저 없이 재생하기

기존 모델링 워크트리 루트에서 Node.js 24.18.0과 설치된 의존성을 사용한다. 다음 명령은 저장 파일을 덮어쓰지 않는다.

```sh
npm run build:core
set -eo pipefail
node --test docs/features/procedural-modeling/verification/p2-sdk.test.mjs
node --import tsx examples/procedural-modeling/p2-replay.ts --frames | cmp - docs/features/procedural-modeling/verification/p2/frames.jsonl
node --import tsx examples/procedural-modeling/p2-replay.ts --cpu | cmp - docs/features/procedural-modeling/verification/p2/cpu.jsonl
node --import tsx --test tests/modeling-{corridor,distribution,transfer,p2-*}.test.ts
node --import tsx examples/procedural-modeling/p2-preservation.ts
```

[SDK 시험](verification/p2-sdk.test.mjs)은 빌드한 `everlight-engine/modeling`으로 여덟 원본을 열고 배치와 표본의 면 키·코너 UV를 확인한다. 두 `cmp`는 이 환경에서 각각 동일한 파일을 재생성했을 때 조용히 끝난다. 환경을 바꿔 파일이 달라지면 첫 차이를 조사하고 [고정표 대조](../../../tests/modeling-p2-samples.test.ts)를 별도로 확인한다.

| 재생 자료 | 읽는 법 |
| --- | --- |
| `frames.jsonl` | 첫 네 행이 같은 형상을 공유하는 표시 메시다. 뒤 여덟 행은 시드 42·43 × 자세 0·1 × 예산 high·low다. 각 행에 `source`, 정의 버전, 자세, 카메라, 크기, 장소별 결정, 부착, 그리기 배치, 표면과 조명이 있다. `draws[].id`로 `instances`의 같은 ID를 찾고 `mesh`와 `surface`로 메시와 표면을 읽는다. |
| `sites` | `m0~m3`은 왼쪽, `m4~m7`은 오른쪽이다. `site.key`가 원래 레이어·모듈·면·격자 주소다. `reason`, `blockedBy`, `distance`와 `representation`으로 탈락 사유와 표현을 조회한다. [전체 및 양방향 분할 시험](../../../tests/modeling-corridor.test.ts)이 같은 결과를 확인한다. |
| `cpu.jsonl` | 시드, 자세, 부품, A~D 순이다. 원본 면과 코너 3개, 가중치, 표시 삼각형, 로컬·월드 위치, 판독 텍셀과 픽셀, 픽셀 중심의 역깊이와 선형 마모·흠집·U·V를 담는다. 두 API가 같은 행을 사용한다. |

개별 구성이나 CLI로 읽을 선언만 필요하면 [재생 명령](../../../examples/procedural-modeling/p2-replay.ts)을 사용한다.

```sh
node --import tsx examples/procedural-modeling/p2-replay.ts --summary 43 1 low
node --import tsx examples/procedural-modeling/p2-replay.ts --source 42 0 high |
  node --import tsx packages/cli/src/main.ts validate source --stdin --input-format json --json
node --import tsx examples/procedural-modeling/p2-replay.ts --crate
```

`--source`는 `workshop@2`의 배치 원본이다. 체결부 원형은 치수를 가진 상자로 선언한다. [복도 예제의 corridorParts](../../../examples/procedural-modeling/corridor.ts)가 상자 치수에 B02의 회전 단면을 적용해 최종 머리 형상을 만든다. 재질과 조명에는 같은 행의 `sites`를 [p2Scene](../../../examples/procedural-modeling/p2-scene.ts)에 전달한다. 전체 결과를 확인할 때는 이 예제 단계까지 재생한다. `--crate`는 같은 표면 스타일을 쓰는 B01 원본이다.

## 실기 원자료 확인하기

다음 명령은 모델링 워크트리 루트에서 실행한다. [저장소에 보존한 보고서와 화면](progress.ko.md#p2-04-실기-결과)만 읽으며 실행 장부를 갱신하지 않는다.

```sh
node --import tsx docs/features/procedural-modeling/measurements/b03-check.mjs docs/features/procedural-modeling/measurements/b03
node --test docs/features/procedural-modeling/measurements/b03-check.test.mjs
```

[검사기](measurements/b03-check.mjs)는 빌드·입력·카메라·순서·표시 버전, 원본 키, 화면 소유자와 역깊이, PNG 크기와 SHA-256을 확인한다. 성분별 오차와 첫 최악 키를 출력한 뒤 같은 시드·자세에 대해 두 API의 선형 표본 불일치 수와 최종 PNG의 RGB 차이를 보여 준다. [회귀 시험](measurements/b03-check.test.mjs)은 보존한 네 쌍의 화면 차이와 손상된 복사본의 거부를 확인한다.

[03 통합 구현 중 P2 독립 검산](prompt.ko.md#03-ultra-통합-구현)에서는 위 요약과 `report.json`의 `stats`를 정답으로 사용하지 않는다. `inputs[pose]`와 `frames[pose].rows`를 [원본 키·코너·가중치와 카메라](p2-sampling.ko.md)에 대조하고 직접 계산한 오차와 집계를 비교한다. 마지막 `webgpu-43/report.json`의 `overall`은 네 실행 전체에 해당한다.

## 3회차에만 실기 실행하기

**아래는 3회차에 사용한 절차다. 네 번을 모두 사용했으므로 다시 실행하지 않는다.**

[측정 전 최적화와 중단 조건](development.ko.md#p2-측정)을 확인한다. 위 CPU 검사와 양쪽 기록 장치 검사를 마친 뒤 첫 시도 전에 사용할 빌드를 커밋한다. 한 사람이 기존 프로세스와 잠금을 확인하고 **같은 출력 루트와 HEAD**를 네 조합 내내 유지한다. 출력 루트는 저장소 밖의 지속되는 경로를 정해 [실행 기록](progress.ko.md)에 남긴다. 재개하면 그 위치와 기존 장부부터 확인한다.

```sh
node --import tsx examples/procedural-modeling/p2-measure.ts "$OUTPUT" webgl2 42
```

`OUTPUT`을 공통 출력 루트로 설정한 뒤 한 조합씩 실행한다. 다음은 `webgl2 43`, `webgpu 42`, `webgpu 43` 순이다. 각 실행의 결과와 남은 횟수를 확인하고 성공했을 때만 다음 조합으로 간다.

- [장부](../../../examples/procedural-modeling/p2-trials.ts)는 `$OUTPUT/p2/<api>-<seed>/`를 먼저 예약한다. 예약만 남거나 실행 중·실패인 경우, 중복 요청이거나 빌드가 다른 경우 진행을 멈춘다. 실패한 폴더를 지우거나 새 루트로 옮겨 다시 시도하지 않는다.
- [측정 명령](../../../examples/procedural-modeling/p2-measure.ts)은 배타 잠금 아래 2 × 2 실수 텍스처 검사까지 25초, 장면 준비 55초, 자세마다 15초를 적용한다. 장치 손실, 프로세스·잠금 충돌, 시간 초과, 응답 중단·결측·불일치가 발생하면 자동 재시도 없이 중단한다. 마지막 정상 판, 원자료, 소진 횟수, 첫 차이와 재개 조건을 기록한다.
- [판독기](../../../examples/procedural-modeling/p2-reader.ts)는 같은 프레임의 `workshop.linear`와 `workshop.visible`, `scene.depth`를 읽는다. 자세별 32행의 CPU·측정값·면 ID·깊이·오차·이상 사유와 빌드·입력·카메라는 `report.json`에, 화면은 `pose-0.png`와 `pose-1.png`에 남는다. `stats`는 64행, 넷째 결과의 `overall`은 256행 기준이다. [표본별 판정](p2-sampling.ko.md#판정과-인계)에 따라 성분별 개수·평균·최대·첫 최악 키를 확인한다. 기록 장치의 빈 픽셀은 실패해야 한다.
