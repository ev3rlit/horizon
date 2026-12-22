# 선언형 테스트 프레임워크 구현 기록

[실행 지시서](../testing-framework-development-prompt.ko.md) · [피처](../features/testing-framework/README.md)

## 기준선

- 시작 커밋은 `da5f0915`이다. Node.js 24.18.0, npm 11.16.0을 사용한다. 로컬 증거 디렉터리는 `artifacts/testing-framework/20261222-1753/`이다. `baseline-status`에 이전 변경을 기록했다. 다른 작업의 월드·컨텍스트·예제·스키마 수정은 별도 관리한다.
- 개발 명세의 피격 예제를 그대로 실행하면 종료 코드 0이다. 입력만 −20으로 바꾼 임시 사본에서는 재생 일치 검사가 통과하고 Node의 배열 대조가 기대 70, 실제 80으로 실패했다. 종료 코드 1과 차이를 `negative.log`에 기록했다.
- 변경 전 `node --import tsx --test tests/composition-algebra.test.ts tests/composition-trials.test.ts tests/composition-replay.test.ts tests/composition-snapshot.test.ts`는 종료 코드 0, 통과 20, 실패·건너뜀 0이다. 근거는 `baseline.log`다.

## 진행 상태

A1~A4, B1~B3, C1~C3, D1~D3은 구현 전이다. 첫 재현 명령은 `node --import tsx --test tests/testing-world.test.ts`다. B1의 실패 위치부터 검증한다.
