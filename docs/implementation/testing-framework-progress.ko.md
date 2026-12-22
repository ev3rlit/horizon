# 선언형 테스트 프레임워크 구현 기록

[실행 지시서](../testing-framework-development-prompt.ko.md) · [피처](../features/testing-framework/README.md)

## 기준선

- 시작 커밋은 `da5f0915`이다. Node.js 24.18.0, npm 11.16.0을 사용한다. 로컬 증거 디렉터리는 `artifacts/testing-framework/20261222-1753/`이다. `baseline-status`에 이전 변경을 기록했다. 다른 작업의 월드·컨텍스트·예제·스키마 수정은 별도 관리한다.
- 개발 명세의 피격 예제를 그대로 실행하면 종료 코드 0이다. 입력만 −20으로 바꾼 임시 사본에서는 재생 일치 검사가 통과하고 Node의 배열 대조가 기대 70, 실제 80으로 실패했다. 종료 코드 1과 차이를 `negative.log`에 기록했다.
- 변경 전 `node --import tsx --test tests/composition-algebra.test.ts tests/composition-trials.test.ts tests/composition-replay.test.ts tests/composition-snapshot.test.ts`는 종료 코드 0, 통과 20, 실패·건너뜀 0이다. 근거는 `baseline.log`다.

## 진행 상태

- **B1 통과** — `tests/testing-world.test.ts`의 `B1: a reproducibly wrong hit`에서 최초 실패 위치, 시드, 범위 검사와 정상·대기 열을 확인했다. 모듈 생성 전 종료 코드 1(`b1-red.log`), 구현 후 통과 1(`b1.log`), 관련 회귀 포함 통과 21, 실패·건너뜀 0(`b1-regression.log`)이다.
- `src/engine/testing/`에 게임의 수식 컴파일러와 리플레이를 이용한 선언·판정·보고서를 추가했다. `npm run check`, `npm run build:core` 및 `everlight-engine/testing`에서 `runTests` 가져오기는 종료 코드 0이다.
- A1~A4, B2~B3, C1~C3, D1~D3은 남아 있다. 다음 명령은 `node --import tsx --test tests/testing-calculation.test.ts`다.
