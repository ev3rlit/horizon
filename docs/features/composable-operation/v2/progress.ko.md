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
