# Collections v2 구현 기록

[단계별 계획](development.ko.md) · [기술 제안](proposal.ko.md) · [v1 대조군](baseline.ko.md)

## M0 — 기준 결과와 분포

기준 커밋 650648b0, Apple M1 Max, Node 22.16.0. [생성기](../../../../tests/support/operation-benchmark.ts)와 수동 집계, 기존 질의, 스냅숏과 변경 표를 비교했다. 20,000행에서 기본 분포는 16그룹·제외 187행이고 `--legacy`는 8그룹·제외 0행이다. [회귀 검사](development.ko.md#모든-단계의-검증과-기록) 63개와 타입 검사가 통과했다.

```bash
node --import tsx tests/operation-bench.mjs --rows 20000
node --import tsx tests/operation-bench.mjs --rows 20000 --legacy
node --import tsx tests/operation-bench.mjs --rows 20000 --batch 200
```

[벤치마크](../../../../tests/operation-bench.mjs)는 생성·인덱스 구축·계산·변경 준비·설치·통지·읽기·해제를 분리한다. 최초 열기와 해제는 단일 표본이다. 통지에는 구독용 결과 읽기가 포함되고 별도 읽기는 추가 호출이다. 요청한 편집 수와 실제로 바뀐 행 수를 구분한다. RSS는 프로세스 전체의 최고치다.

## M1 — 안전성 판정

[분석기](../../../../packages/engine/src/operation/optimizer.ts)는 원래 질의를 검증한 뒤 정규화한 바인딩과 공유 뷰 사용처를 따라간다. 같은 표의 필수 숫자 열과 단순 비교만 허용한다. 호스트, 시간, 호출, 임의 누적, 다른 필터 등은 사유를 반환한다. 상세 판정은 패키지에 공개하지 않는 컴파일 진단으로만 수집하며 [검사 예](../../../../tests/operation-analysis.test.ts)에 호출 방법이 있다. 기존 `explain()`과 저장 문서는 유지한다.

직접 선언, 파이프, JSON·YAML 왕복, 공유 해제, 포트 미호출을 포함해 65개 회귀 검사와 `tsc --noEmit`, `npm run build:core`가 통과했다. 빌드한 기존 operation 선언 파일을 기준본과 바이트 단위로 비교했다.

## M2 — 두 지표의 한 번 갱신

[컴파일러](../../../../packages/engine/src/operation/plan.ts)는 검증된 건수·합계 후보를 전체 계산과 기존 인덱스에 함께 연결한다. 첫 입력 20,000건에서 두 작성법의 스냅숏 집계 입력이 각각 20,000건, 한 척의 필터 이탈 후 재투영은 각각 1건이다. 내부 진단에서 `combine: false`를 사용한 대조군은 40,000건과 39,998건이다. 이 카운터 차이를 경과 시간으로 환산하지 않는다.

[16개 설정 비교](../../../../tests/operation-combine.test.ts)와 [표 편집·두 월드·창고 검사](../../../../tests/operation-pair-edits.test.ts)를 포함해 71개와 타입 검사가 통과했다. 합계 범위 초과 시 원본 필드 경로로 실패하고 확정하지 않는다. 추가 입력과 시계 콜백이 있는 경우 기존 전체 갱신을 유지한다. 중단 시에는 물리 식 선택만 해제하면 저장 데이터 변경 없이 원래 계획을 쓴다.

## M3 — 검증 이후의 조기 종료

[실행기](../../../../packages/engine/src/composition/record-plan.ts)는 확인된 루트 `first`, 고정 `limit`, `some`의 중단 요청을 단순 필터·숫자 열 투영·중첩 `flatMap`으로 전달한다. `optimize.fuse: false`로 기존 경로와 대조할 수 있다. 호스트, 동적 한도, 정렬, 공유 소비자와 실패할 수 있는 수식은 기존 경로를 유지한다.

[회귀 테스트](../../../../tests/operation-prefix.test.ts)에서 순수 필터의 첫 행 일치 시 1회, 무일치 시 20,000회 조건을 평가했다. 스키마는 여전히 전체 입력을 검사한다. 뒤쪽 오류와 측정 포트의 20,000회 호출도 보존했다. 타입 검사와 회귀 검사 79개가 통과했다.

## M4 — 열 선택과 중간 결과 비교

[열 선택](../../../../packages/engine/src/operation/projection.ts)은 검증한 숫자 열을 이름만 바꿔 투영한 뒤 정적으로 집계하는 경우 중간 레코드를 생략한다. 집계에서 쓰는 열을 원래 이름으로 되돌리고 필터·그룹·정렬 조건은 보존한다. 입력을 읽을 때의 전체 스키마 검사는 유지한다. 동적 키, 실패 가능 식, 공유 뷰와 단위 값은 보수적으로 제외한다. [테스트](../../../../tests/operation-projection.test.ts)와 함께 81개 및 타입 검사가 통과했다.

```bash
node --import tsx tests/operation-strategy-bench.mjs
node --import tsx tests/operation-strategy-bench.mjs --case projection --rows 1000 --samples 60
node --import tsx tests/operation-strategy-bench.mjs --case projection --rows 100000 --samples 12 --warmup 4
```

7b960c64 위 M4 변경, M0와 같은 환경. [독립 프로세스에서 순서를 바꾼 두 회차](../../../../tests/operation-strategy-bench.mjs)의 전체 갱신 중앙값 범위다. 기본은 20,000행, 예열 10회·30회 측정이다. RSS는 프로세스 최고치 범위이고 속도와 메모리를 별도로 판단한다.

| 시나리오와 비교한 규칙 | 끔(ms) | 켬(ms) | 끔 / 켬 RSS(KiB) |
| --- | ---: | ---: | --- |
| 한 소비자, 결합 | 1.865–1.900 | 1.773–1.860 | 147616–150768 / 147008–148064 |
| 두 집계, 뷰 공유 | 2.993–3.051 | 2.119–2.234 | 146064–147840 / 148336–151568 |
| 첫 값과 합계, 뷰 공유 | 2.504–2.591 | 1.910–2.003 | 153760–154304 / 149808–151888 |
| 9열 중 1열 사용, 투영 생략 | 10.75–11.57 | 3.890–4.828 | 201840–202416 / 187776–200464 |

마지막 행의 p95는 끔 12.22–25.97ms, 켬 5.161–5.630ms였다. 1,000행에서도 중앙값 0.4833–0.4861 → 0.1400–0.1438ms, 100,000행은 56.55–61.69 → 22.00–24.74ms였다. 이 범위의 투영 생략을 기본 적용했다. 내부 `project: false`로 대조할 수 있다. 공유와 결합은 기존 정책을 유지한다. 기기나 데이터 크기별 임계값은 도입하지 않았다.
