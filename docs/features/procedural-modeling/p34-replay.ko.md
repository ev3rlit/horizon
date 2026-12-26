# P3·P4 원본 편집과 기능 확인

[03 판정표](progress.ko.md#03-ultra-통합-구현) · [통합 아키텍처](architecture.ko.md) · [SDK 사용법](../../guides/presentation/modeling.ko.md) · [04 원자료 검산](#04-원자료-검산)

## 같은 편집을 다시 열기

Node.js 24.18.0에서 저장소 루트를 기준으로 실행한다. `out`은 새 결과를 저장할 임시 경로다. 아래 예제들은 원본을 덮어쓰지 않는다.

```sh
D=docs/features/procedural-modeling
E=examples/procedural-modeling
out=$(mktemp -d)
npm run build
npm --prefix packages/cli run build
node --test "$D"/verification/{p2-sdk,p34-sdk}.test.mjs
node --import tsx packages/cli/src/main.ts inspect model --file "$D/verification/p34/plant.source.json" --assets "$D/verification/p34/plant.assets.json" --json
node --import tsx "$E/p3-updates.ts"
node --import tsx "$E/p3-publication.ts"
node --import tsx "$E/p3-replay.ts" --partial | node --import tsx "$E/p3-replay.ts" --compare /dev/stdin
node --import tsx "$E/p3-project.ts" --save "$out/projects"
node --import tsx "$E/p3-project.ts" --reopen "$out/projects"
node --import tsx "$E/p3-glb.ts" "$out/glb"
node --import tsx "$E/p4-plant-replay.ts"
```

- [B04](../../../examples/procedural-modeling/p3-projects/B04-3.yaml)와 [B05](../../../examples/procedural-modeling/p3-projects/B05-3.yaml)는 예제의 프로젝트 파일이다. 편집 3번까지 적용된 공유 폭과 개별 색·위치·돌출이 들어 있다. `--reopen`은 0번과 3번의 JSON·YAML을 새 프로세스에서 열고 4번까지 이어서 편집한다. 미리보기에서 부분 계산을 켜도 전체 결과를 게시한다. 후보 입력이 다르거나 검증이 실패하면 그 세션의 원형과 표시 캐시를 폐기한다. 전체도 실패하면 직전 정상 판을 유지한다.
- [60건 비교](p3-comparison.ko.md#편집-순서와-비용)는 각 경로를 다른 프로세스에서 실행한다. 양쪽의 원본·선택·기하·재질·진단과 기준 시점이 모두 맞으면 `{"matches":60}`이다. [LOD 시험](../../../tests/modeling-lod.test.ts)은 간소화한 표시 삼각형에서 얻은 배치와 광선으로 상세 면을 다시 고른다. 생략한 부품은 화면에서 선택할 수 없다.
- [GLB 검사기](../../../examples/procedural-modeling/p3-glb.ts)는 정적 메시를 파일로 내보내고 출력 바이트를 다시 읽는다. 각 `.glb.json`에 배치와 노드·프리미티브의 대응, 손실과 오차가 있다. 편집은 프로젝트 원본에서 재개한다.
- [식물 원본](verification/p34/plant.source.json)과 [형상·리그·가중치](verification/p34/plant.assets.json)는 별도 입력이다. 에디터 선언 탭의 **3D 편집**에서 같은 에셋 파일을 고른다. [원본과 자세 생성 코드](../../../examples/procedural-modeling/p4-plant.ts)의 기본 설정은 열매 축당 16칸이다. `tick` 0·1·2에서 바람은 0·1·2 m/s다. 편집 판은 유지하면서 표시 판만 갱신한다. 장치나 평가 객체가 바뀌면 이전 선택 토큰을 재사용할 수 없다.

## 화면을 확인하는 방법

[참조 렌더러 예제](../../../examples/procedural-modeling/studies.ts)는 실제 표시 메시의 좌표와 색을 읽는다. 첫 명령은 같은 식물의 세 자세, 둘째는 0.125 m 격자에서 구와 합집합·차집합을 나란히 그린다. 시드 42, 1080 × 480, 픽셀당 12회 표본을 사용한다. 두 장면 모두 CPU에서 처리한다.

```sh
node --import tsx "$E/studies.ts" "$out" wind 12
node --import tsx "$E/studies.ts" "$out" volume 12
```

[편집기 확인](../../../packages/editor/tests/modeling-preview.mjs)은 GPU·WebGL을 끈 단일 브라우저에서 장갑판을 클릭하고 10 → 8 → 10 m를 시험한다. [장치 확인](../../../examples/procedural-modeling/integrated-check.ts)은 별도의 브라우저에서 실제 렌더러를 사용한다. 기존 그래픽 작업과 잠금이 없는지 매번 확인하고 아래 각 줄을 **하나씩** 실행한다. 실패나 중단이 있으면 출력을 보존하고 원인을 먼저 확인한다.

```sh
node packages/editor/tests/modeling-preview.mjs "$out/editor.png"
node --import tsx "$E/integrated-check.ts" "$out" webgl2
node --import tsx "$E/integrated-check.ts" "$out" webgpu
```

각 API의 `functional/<api>/report.json`에는 빌드, 장치, 고정 카메라, 읽은 픽셀, 깊이, 배치와 면 키, 버퍼별 쓰기, 자원 반납과 PNG 해시가 담긴다. 초기 상태와 색 변경, 이동, 개별 돌출을 B04·B05 각각 네 장으로 확인한다. 식물은 세 자세의 잎에서 `["leaf","face","abc"]`를 읽는다. 11장은 기능 확인용이다. 30건의 p95나 장치별 비용 채택 근거로 사용할 수 없다.

## 04 원자료 검산

**측정은 끝났다.** [P3 실기 8/8회와 P4 CPU 6/6회](progress.ko.md#04-persistent-통합-측정)를 모두 사용했다. [05 Ultra](prompt.ko.md#05-ultra-최종-교차-검증)에서는 아래 명령으로 저장한 장부를 새 경로에 푼다. GPU나 새 추출 실행 없이 04에서 기록한 시각·비용·형상으로 당시 결과를 확인할 수 있다. 독립적인 05 판정에는 각 실행의 원자료를 사용한다.

```sh
D=docs/features/procedural-modeling
E=examples/procedural-modeling
M="$D/measurements"
out=$(mktemp -d)
node "$M/archive-04.mjs" --restore "$M/04" "$out/ledger"
node --import tsx "$E/p3-measure.ts" --verify "$out/ledger" > "$out/p3.json"
cmp "$out/p3.json" "$M/04/p3-summary.json"
node --import tsx "$M/report-04.mts" --verify "$out/ledger" "$M/04"
```

[목록과 SHA-256](measurements/04/manifest.json)에는 795개 경로가 있다. [복원 도구](measurements/archive-04.mjs)는 같은 내용만 공유한다. 원 측정기의 이름은 `modeling-04-host-1`로 표시하고 `build.json`과 15개 `run.json`의 루트는 새 절대 경로로 맞춘다. 원래 장부의 시도 번호·상태·시작 시각·빌드·관측 해시는 유지한다. 이미 존재하는 대상에는 쓰지 않는다.

| 복원 위치 | 확인할 값 |
| --- | --- |
| `p3-check-1/` | B04·B05의 CPU 관측과 호출, GLSL·WGSL 기록 장치의 쓰기·반납, `plant.json`의 자세와 부착, `plant-cpu.json`의 바인드와 가중치 |
| `p3-trial-{1..8}/capture/` | 각 `report.json`의 장치·시각·카메라·선택·쓰기, 0~30번의 원본 관측 JSON과 PNG. 0번은 초기 화면이다. |
| `p4-volume/trial-{1..6}/` | `run.json`의 입력과 자원 한도, `surface.json`의 원본 정점·삼각형·키와 추출 보고서, `facts.json`의 교점·오차·선택·시간·최대 RSS |

[편집 240건](measurements/04/edits.csv)의 `latencyMs`는 `confirmedMs - acceptedMs`다. [실행별 요약](measurements/04/runs.json)은 경로별 변동 폭과 격자별 통계를, [편집 종류별 대조](measurements/04/p3-summary.json)는 호출·바이트의 전체 값, 부분 값과 차이를 담는다. [집계기](measurements/report-04.mts)는 같은 격자의 표면 파일 해시를 대조하고 복원된 형상에 엔진의 닫힌 입체 검사를 적용한다.

[두 격자의 오차 비교도](measurements/04/radius.png)는 복원한 첫 번째와 두 번째 실행의 표면에서 그렸다. [그리기 도구](measurements/surface-04.mts)는 CPU 참조 렌더러의 재질·법선·깊이를 읽는다. 세 꼭짓점의 반지름 오차 중 가장 큰 값이 삼각형의 색을 정한다. [구간과 통계](progress.ko.md#p4-단위-구-6회)는 화면에 가려진 삼각형도 포함한다.

```sh
node --import tsx "$M/surface-04.mts" "$out/ledger" "$out/radius.png"
cmp "$out/radius.png" "$M/04/radius.png"
```

보관할 때는 `node "$M/archive-04.mjs" --pack "$evidence" "$M/04"`로 측정 완료 후의 외부 원본을 새 폴더에 담았다. `node --import tsx "$M/report-04.mts" --write "$evidence" "$M/04"`로 편집 표와 실행 요약을 추가했다. 이 두 명령은 기존 보관본을 덮어쓰지 않는다.

## 04 전용 측정

**실행 이력으로만 보존한다.** [04 프롬프트](prompt.ko.md#04-persistent-측정과-개선)와 [중단 조건](development.ko.md#persistent-완료와-중단)에 따라 빌드 `4f1d6415`에서 아래 순서를 마쳤다. `evidence`는 당시 저장소 밖의 공통 루트다. 남은 횟수는 두 측정 모두 0회다.

1. `node --import tsx "$E/p3-measure.ts" --baseline "$evidence"`로 현재 빌드에서 60건과 식물 세 틱을 CPU·기록 장치로 재생한다. `p3-check-1`이 변경 전 기준이다. 실제 쓰기와 원형·메시 생성을 구분한다.
2. 미달한 경우에만 해당 원인을 한 가지씩 개선한다. 다른 커밋에서 `--candidate`로 최대 두 안까지 대조한다. 동등성을 유지하고 기존 지표의 악화 없이 미달을 줄인 안만 유지한다.
3. 채택 조건이 충족된 빌드에서 `--freeze`를 한 번 실행한다. 이후 P3와 P4는 같은 `build.json`과 `.measure.lock`을 사용한다. 빌드와 환경을 바꾸지 않는다.
4. 다른 그래픽 작업과 배타 잠금을 확인한 뒤 `node --import tsx "$E/p3-measure.ts" --measure "$evidence"`를 실행한다. 에셋 2개 × API 2개 × 경로 2개로 8회다. 완료 후 `--verify`로 원자료 240건을 120쌍으로 대조한다. p95는 각 30건의 29번째 값이다. 잠금 충돌·시간 초과·장치 손실·응답 중단 시 자동으로 재시도하지 않는다. 소형 검사 25초, 장면 55초, 프레임 15초를 지킨다.
5. `node --import tsx "$E/p4-volume-measure.ts" --measure "$evidence"`는 25³·49³ 표본을 한 쌍씩 세 번 실행한다. 매회 새 프로세스, 30초와 최대 RSS 1 GiB를 지킨다. 초과 시 즉시 중단한다. 재현된 닫힌 표면과 선택 키, 축 교점, 반지름·부피 오차, 시간·메모리의 중앙값과 범위를 보고한다.

예약하거나 실패한 슬롯도 횟수에 포함한다. 장치 또는 자원 이상, 한도 소진, 누락, 동등성 실패와 재사용 기준 미달은 해당 단계의 미완료 사유다. 마지막 정상 판과 첫 차이, 재개 조건을 기록한다.
