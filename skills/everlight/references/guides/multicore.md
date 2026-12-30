---
id: guides/multicore
kind: guide
parent: guides
title: 월드와 Execution의 CPU 배분
summary: 프로젝트의 멀티코어 기본값과 플랜·요청별 직렬 실행을 조합하고 워커의 실제 참여와 재사용을 확인한다.
keywords: [멀티코어, 멀티 코어, 멀티스레드, 싱글 스레드, 병렬 실행, CPU 자원 관리, 워커 재사용, 적응형, 실행 정책, multicore, worker reuse, execution policy, CPU budget, adaptive scheduling, execution.host, openTogether, cpu.reuse, Node.js, Bun]
related: [fundamentals/execution-boundary]
guideRefs: [architecture/multicore#policy, architecture/multicore#worlds, architecture/multicore#execution]
tests: [tests/everlight-skill.test.mjs, tests/policy-group.test.ts, tests/policy-warm.test.ts, tests/policy-port.test.ts]
---

먼저 같은 틱에 **독립적으로 진행할 월드나 실행 세션이 몇 개**인지 확인한다. 한 소유자가 순서대로 확정해야 하는 계산은 그대로 둔다. 기존 동기 호출과 DSL의 `parallel`만으로 CPU 워커가 생기지는 않는다.

```sh
node --import tsx packages/cli/src/main.ts describe guide 'architecture/multicore#policy' --json
node --import tsx packages/cli/src/main.ts describe api 'everlight-engine/execution#host'
```

## 실행 경로 고르기

- **월드**는 [Node 워커와 메인의 두 파일 예제](../../../../docs/guides/architecture/multicore.ko.md#policy)에서 시작한다. 워커에 `residentWorker()`를 등록하고, 메인에서 같은 프로젝트의 작업에 `execution.host(project, node.workers(entry))` 하나를 공유한다. `host.open(execution.request(plan))`을 기다린 뒤 성공한 세션에 `dispatch`로 명령을 보낸다.
- **독립 Execution**은 `execution.compileExecution`의 성공 값과 어댑터 등록 정보, 독립 세션 목록으로 `execution.batch(plan, adapter.registration, sessions)`를 만든다. 호스트에는 `execution.adapters(adapter)`, 워커에는 `execution.executionWorker([adapter])`를 연결한다. 배치를 요청하고 열린 세션의 `advance`로 진행한다. 월드와 배치를 함께 시작하면 `host.openTogether([execution.request(worldPlan), execution.request(batch)])`로 예산을 나눈다. [공동 배분 시험](../../../../tests/policy-group.test.ts)에서 등록과 해제까지 확인한다.
- **브라우저**에서는 `everlight-engine/cpu/web`의 `workers`와 `serveWebCpuWorker`를 쓴다. [마을 실험실](../../../../examples/multi-world-runtime/lab/execution-policy.ko.md)에서 기본 동기 실행과 `?policy=auto`를 비교한다. 기존 풀의 `?workers=4`와 자동 정책은 함께 쓰지 않는다.

## 정책을 바꿀 범위 고르기

| 의도 | 적용할 위치 |
| --- | --- |
| 프로젝트 전체에서 CPU에 맞춰 자동 배분 | 표준 호스트의 기본값을 쓰거나 `runtime.define`에 `execution.policy(cpu.adaptive(), cpu.throughput(), cpu.balance())`를 포함한다. |
| 특정 플랜의 CPU 몫 제한 | `runtime.compile(project, execution.policy(cpu.scale(0.75)))`로 컴파일한다. 기존 플랜이면 `execution.withPolicy(plan, policy)`로 파생 플랜을 만든다. |
| 이번 실행만 싱글 스레드 | `execution.request(plan, { policy: execution.policy(cpu.serial()) })`를 연다. |
| 이번 실행에 최소 두 워커 필요 | `cpu.parallel()`을 요청하고 열기 실패를 처리한다. 자리가 부족할 때 로컬 실행도 허용하면 `cpu.available()`을 쓴다. |
| 작업량에 따라 직접 결정 | 호스트에 `cpu.register`로 검증기와 함수를 주입한다. 정책에는 `cpu.algorithm`으로 ID·버전·매개변수를 선언하고 요청에 `workload`를 전달한다. |

가까운 범위의 선택이 우선해도 상위 `reserve`·`scale`·`limit`은 유지된다. 프로젝트 전체에서 워커를 금지하려면 `cpu.limit(0)`을 쓴다. 기본 호스트는 논리 CPU 한 자리를 남기고 최대 16개까지 검토한다. 자동 정책은 워커 진입점이 없거나 독립 묶음이 부족하면 로컬을 선택할 수 있다.

## 실제 참여와 처리 비용 확인하기

1. 틱 루프 밖에서 한 번 열고 같은 세션으로 진행한다. 작업 후 `session.decision()`에서 `width`(요청), `actual`(설치), `activeSlots`(참여), `reason`·`fallback`(선택 근거)을 확인한다. 적응형은 정상 종료한 관측을 다음 실행에 반영한다.
2. 세션을 바꿔도 물리 워커를 남기려면 사용자 코드가 전역 상태를 남기지 않는지 확인한 뒤 호스트의 `node.workers`와 워커의 `serveNodeCpuWorker` 양쪽에 `cpu.reuse()`를 전달한다. 다음 세션의 `reused`와 `launched`로 검증한다. `finally`에서 각 세션의 `close()`를 기다리고 마지막에 호스트를 닫는다.
3. **Node.js를 기준**으로 같은 입력과 결과를 직렬과 대조한다. 워커 준비·세션 열기·예열·본 처리·종료 시간을 나누고 처리량과 틱 지연 p95를 함께 본다. [10,000틱 비교](../../../../docs/features/execution-policy/steady/results.ko.md)에서는 마을과 지형은 멀티코어, 가벼운 편향 배치는 직렬이 빨랐다. Bun 수치는 참고 자료로만 사용한다.
