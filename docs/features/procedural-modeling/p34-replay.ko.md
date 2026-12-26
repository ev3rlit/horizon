# P3·P4 원본 편집과 기능 확인

[03 판정표](progress.ko.md#03-ultra-통합-구현) · [통합 아키텍처](architecture.ko.md) · [SDK 사용법](../../guides/presentation/modeling.ko.md) · [04 실행 조건](development.ko.md#persistent-완료와-중단)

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

## 04 전용 측정

03에서 사용한 04 측정 한도는 P3 0/8회, P4 0/6회다. 다음 명령은 [04 프롬프트](prompt.ko.md)와 [중단 조건](development.ko.md#persistent-완료와-중단)을 적용할 때만 사용한다. 최초 실행 때 저장소 밖에 빈 폴더 하나를 만들고 그 절대 경로를 `evidence`로 정한다. 재개할 때는 같은 폴더와 장부를 사용한다.

1. `node --import tsx "$E/p3-measure.ts" --baseline "$evidence"`로 현재 빌드에서 60건과 식물 세 틱을 CPU·기록 장치로 재생한다. `p3-check-1`이 변경 전 기준이다. 실제 쓰기와 원형·메시 생성을 구분한다.
2. 미달한 경우에만 해당 원인을 한 가지씩 개선한다. 다른 커밋에서 `--candidate`로 최대 두 안까지 대조한다. 동등성을 유지하고 기존 지표의 악화 없이 미달을 줄인 안만 유지한다.
3. 채택 조건이 충족된 빌드에서 `--freeze`를 한 번 실행한다. 이후 P3와 P4는 같은 `build.json`과 `.measure.lock`을 사용한다. 빌드와 환경을 바꾸지 않는다.
4. 다른 그래픽 작업과 배타 잠금을 확인한 뒤 `node --import tsx "$E/p3-measure.ts" --measure "$evidence"`를 실행한다. 에셋 2개 × API 2개 × 경로 2개로 8회다. 완료 후 `--verify`로 원자료 240건을 120쌍으로 대조한다. p95는 각 30건의 29번째 값이다. 잠금 충돌·시간 초과·장치 손실·응답 중단 시 자동으로 재시도하지 않는다. 소형 검사 25초, 장면 55초, 프레임 15초를 지킨다.
5. `node --import tsx "$E/p4-volume-measure.ts" --measure "$evidence"`는 25³·49³ 표본을 한 쌍씩 세 번 실행한다. 매회 새 프로세스, 30초와 최대 RSS 1 GiB를 지킨다. 초과 시 즉시 중단한다. 재현된 닫힌 표면과 선택 키, 축 교점, 반지름·부피 오차, 시간·메모리의 중앙값과 범위를 보고한다.

예약하거나 실패한 슬롯도 횟수에 포함한다. 장치 또는 자원 이상, 한도 소진, 누락, 동등성 실패와 재사용 기준 미달은 해당 단계의 미완료 사유다. 마지막 정상 판과 첫 차이, 재개 조건을 기록한다.
