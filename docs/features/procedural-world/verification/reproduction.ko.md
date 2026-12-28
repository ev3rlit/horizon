# 01 검증 기록 · 먼저 자르면 무엇이 달라지는가

2026-12-28 · 기준 `main@1be5670782763ce951eb30e409de5ced3d560122` · Node.js v24.18.0, tsx, macOS, 저장소 루트, 의존성 설치 상태. [검사 코드](probe.mts)와 [관측값](observed.json)은 설계 검토용이다. 해당 리비전의 동작이 바뀌면 대조군부터 다시 측정한다. 제한을 영구적인 엔진 합격 조건으로 고정하지 않는다.

## 재현

```sh
dir=docs/features/procedural-world/verification
out=$(mktemp)
node --import tsx "$dir/probe.mts" > "$out" && cmp "$dir/observed.json" "$out"
```

같은 환경에서 두 번 실행해 출력 바이트가 일치했다. 길이 비교의 표기 정밀도는 소수점 아래 아홉 자리다. 모든 기기와 실행 백엔드에서 비트 단위 일치를 보장하지 않는다. 파일 로더와 허용 목록의 경계를 분리하기 위해 저장소 내부의 프로젝트 연결기도 직접 호출한다. 샘플 앱의 공개 API 사용 예로 복사하지 않는다.

| 검사 | 고정한 조건과 바꾼 것 | 관측과 해석 |
| --- | --- | --- |
| 도로 단면 | 3차 베지어 제어점 (0,0,0), (0,2,50), (35,8,90), (90,8,130)m. 폭 8m 직선 단면. 곡선 매개변수 0.5에서 분할 순서만 변경 | 각각 쓸면 왼쪽·중앙·오른쪽의 3차원 거리 [0.160067348, 0, 0.160067348]m. 하나의 곡면으로 쓸고 자르면 [0,0,0]m. 매개변수의 절반이 호 길이의 절반이라는 가정은 없다. 메시·법선·포장 이음은 후속 시험이다. |
| 분지 경계 | 1m 격자 5×5, 외곽 10m·내부 0m. 중앙 열을 공유한 두 3×5에도 같은 높이를 전달 | 중앙의 `lakeDepth`가 전체 10m, 왼쪽과 오른쪽에서 각각 0m. 정적 배수 계산의 외곽 조건이 달라진다. 실제 강수 시뮬레이션 수치로 쓰지 않는다. |
| 교차하는 길 | XZ에서 두 대각선이 원점을 통과하도록 한 경로의 두 거리와 `fields.path` 결과 비교 | 원점에 14.142135624m와 62.426406871m 두 통과가 있지만 `along`은 첫 값 하나를 반환한다. 접촉 층과 차선 선택에는 추가 식별자가 필요하다. |
| 식생 간격 | 0.75m마다 우선순위가 낮아지는 후보 8개, 간격 1m·한도 20. `resolveModelSites`에 전체·역순·첫 영역 누락을 전달 | 앞 두 경우는 0,2,4,6이 남는다. 첫 영역이 빠지면 1,3,5,7이다. 같은 집합을 정렬하는 성질과 서로 다른 집합이 같은 결과를 내는 성질을 구별한다. 렌더링의 `scatter`에 이 결과를 일반화하지 않는다. |
| 선언 파일 | 같은 `curve.resample(path, 8)`의 컴파일 문서를 Operation 실행기와 v5 바인딩 연결기에 전달 | 실행은 성공하고 연결기는 `value.op`에서 `model.project.external`로 거절한다. 파일의 권한·비용 검사를 유지해야 한다. |
| TALUS | 배포용 `talus.model.json`을 읽고 나머지는 기본값으로 둔 채 적재함 1,580mm와 2,080mm를 각각 상세 평가 | 107개 메시·198개 배치. 앞바퀴 Z = −1.65m 유지, 뒷바퀴 Z = 1.75→2.25m, 축거 3.4→3.9m, 반지름 0.405m. 좌우 X = ±0.8337m. 바퀴의 기준 위치를 확인했다. 조향·접지·하중 응답은 미실행이다. |

## 기존 회귀 검사

```sh
node --import tsx --test --test-concurrency=2 \
  tests/operation-{curve,surface,domains}.test.ts \
  tests/modeling-distribution.test.ts tests/model-project-{plan,source}.test.ts \
  tests/composition-streaming{,-contacts}.test.ts \
  packages/rendering/tests/{terrain,terrain-window,scatter,ground-masks,virtual-world,virtual-host,cloud,atmosphere}.test.ts \
  examples/procedural-modeling/pickup/project-cache.test.ts
```

zsh에서 위 17개 파일을 함께 실행해 **108건 통과, 실패·취소·건너뜀 각 0건**을 확인했다. 검사 스크립트의 6개 사례는 이 집계에서 제외했다. TypeScript는 저장소 설정을 상속하고 Node 타입과 Vite 클라이언트 선언을 포함한 임시 프로젝트에서 `probe.mts`와 의존 소스를 `noEmit`으로 검사했다. 선택한 코드와 예제는 기준 커밋과 같은 상태였다.

렌더링 시험에는 [호출을 기록하는 장치](../../../../packages/rendering/tests/host-kit.ts#L177-L180)가 포함된다. WebGPU·WebGL 2 실기, 실제 운전, 관찰자 반응, 프레임 시간·메모리는 01에서 측정하지 않았다. 제안한 전체 월드의 성능이나 시각 품질은 판정할 수 없다.
