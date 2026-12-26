# Collections v3 구현 기록

[단계별 계획](development.ko.md) · [설계 근거](proposal.ko.md) · [v2 대조 실험](verification.ko.md)

## M0 · 대조군

`31c3b7b8` 기준, Apple M1 Max와 Node 24.18.0. [회귀 테스트](../../../../tests/operation-v3-baseline.test.ts)에 프로젝션 파이프라인, JSON·YAML 복원, 집합과 위치 연산, 수동 합산과 구독 비교를 고정했다. 20,000행에서 지표 세 개의 전체 계산은 최초 60,000건과 변경 후 59,997건, 명시적 집계는 최초 20,000건과 변경 후 1건이다. 서로 다른 카운터를 속도 배수로 환산하지 않는다. `tsc --noEmit`과 Saltwake 포함 관련 검사 90개가 통과했다.
