# 반응형 컨텍스트와 로컬라이징 진행 기록

## 2026-12-23 02:45 KST · 1단계 · 반응형 평가 통과

- `src/engine/context/{schema,compile,graph}.ts`에 의미 타입·단위, 등록 연산 버전, 조건부 읽기, 실패 시 기존 연결 보존을 구현했다. `tests/context-reference.ts`는 원본 선언을 매번 해석한다. 시드 19127의 변경 500회에서 분기·값·제공자와 순환 거절을 대조했다.
- `node --import tsx --test tests/context-evaluation.test.ts tests/composition-{signal-observation,aggregation}.test.ts` 24/24 통과(`stage1.log`). 코어와 해당 시험 타입 검사 통과. 프로필과 자원 효과는 아직 연결 전이다.
- 다음 명령은 `node --import tsx --test tests/context-scope.test.ts`다. 부모와 같은 값의 재정의와 출처만 바뀌는 경우를 검증한다.

## 2026-12-23 02:41 KST · 변경 전 기준선

- 시작 커밋 `dfb75c50`, Node.js 24.18.0, npm 11.16.0. 작업 트리의 씬·렌더러·게임 예제·헌법 등 기존 변경과 이 피처의 기획 문서를 구분했다. [실행 지시](../reactive-context-development-prompt.ko.md)의 1~9단계와 최종 검증은 아직 진행 전이다.
- 증거는 `artifacts/reactive-context/run.wgCidorp/`에 둔다. 변경 전 `baseline.status`와 `baseline.head`, 기준선 시험 38/38, `npm run check`, `test:schemas`(64개), `test:ui`(48/48), CLI·에디터 타입 검사를 확인했다. `test:network`는 샌드박스의 루프백 차단으로 5건 실패한 뒤 로컬 서버를 허용해 47/47 통과했다.
- `before.json`에 [기존 화면](../features/reactive-context/development.ko.md)의 철검·수량 2·장착 이름과 포커스 확인 후 보낸 `equip` 한 건, Impact 명령 9건을 기록했다. 체력 순서는 100, 100, 75, 50, 50, 50, 25, 0, 0이다. 접촉 사건은 75, 50, 25, 0이며 거절과 실패 코드는 `target.shielded`, `emitter.fault`, `target.depleted` 순이다.
- 첫 재현 명령은 `node --import tsx --test tests/context-scope.test.ts`다. 부모와 같은 값의 고정 시험은 `src/engine/context`가 없어 실패했다(`red-scope.log`). 다음 작업은 선언 컴파일과 증분 평가, 범위별 값의 출처 확인이다.
