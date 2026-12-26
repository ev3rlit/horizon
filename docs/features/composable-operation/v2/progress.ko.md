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
