# Live Canvas 01 · 외부 작업에서 열린 문서까지

2026-12-29 · 로컬 `main` `5b20bee7` · Node.js 22.16.0 · [검증 코드](transport.probe.mjs) · [관련 시험 LC01~03·07~08](../../development.ko.md#acceptance)

**첫 단절은 파일 변경을 열린 작업본에 반영하는 곳이다.** 같은 TALUS 폴더에서 CLI가 두 번 저장하는 동안 파일 변경을 감지할 수 있었다. 처음 연 문서의 길이는 그대로였다. 같은 문서에 기존 `stageSource`로 변경을 전달하면 화면용 모델의 길이가 바뀌고 실행 취소도 된다.

## 실험 · 저장과 표시를 분리한다

저장소 루트에서 실행한다. [검증 코드](transport.probe.mjs)는 [차량 원본](../../../../../examples/procedural-modeling/pickup/talus/project.yaml)과 모듈 13개를 임시 폴더에 복사한다. 실제 데스크톱 프로젝트 호스트를 Node에서 열고 폴더 선택 함수에 이 경로를 공급한다. [일반 폴더 열기](../../../../../examples/procedural-modeling/pickup/project-files.ts)의 `openNative`가 돌려준 전달본으로 `readModelProjectSync → compileModelProject → openModelProject`를 실행한다. 이후 문서를 닫지 않은 채 명령마다 별도 프로세스로 CLI 소스를 실행한다.

```sh
node --import tsx docs/features/live-authoring/verification/01/transport.probe.mjs
node --import tsx --test --test-concurrency=2 packages/cli/tests/model-project-storage.test.ts examples/procedural-modeling/pickup/project-files.test.ts packages/cli/tests/live-world.test.ts packages/editor/tests/live-world.test.ts packages/editor/tests/project/host.test.mjs
```

| 동작 | 파일의 적재함 길이(mm) | 메모리의 길이(mm)와 문서판 | 독립 확인 |
| --- | ---: | --- | --- |
| 폴더 열기 후 `inspect model` | 1,580 | 1,580 · 0 | CLI와 열린 문서의 원본 지문 일치 |
| 읽기 전용으로 1,830 편집 시도 | 1,580 | 1,580 · 0 | `permission.denied` |
| 2,080 저장 후 새 CLI 조회 | 2,080 | 1,580 · 0 | 파일 변경 통지, 저장 판과 조회 판 일치 |
| 직전 판을 기준으로 1,780 저장 후 재조회 | 1,780 | 1,580 · 0 | 파일 변경 통지, 저장 판과 조회 판 일치 |
| 첫 편집의 요청 ID·인수·기준 판으로 재전송 | 1,780 | 1,580 · 0 | `revision.conflict`, 파일 바이트 유지 |
| 최신 루트 전문을 문서에 명시적으로 `stageSource → complete` | 1,780 | 1,780 · 1 | 문서와 마지막 CLI 조회의 원본 지문 일치 |
| 열린 문서에서 `undo` | 1,780 | 1,580 · 2 | 디스크 바이트 유지 |

- [모델 CLI](../../../../../packages/cli/src/model-project.ts)는 매번 참조 파일 집합과 정체성·내용을 읽고 별도 문서를 열어 처리한 뒤 닫는다. 두 편집은 `--call talus --field bedLength --value 값 --expected-revision 직전조회판`을 사용했다. 두 응답의 `versions`는 각각 `draft=1, evaluation=1, view=null, file=1`이다. 다음 편집의 기준은 `savedRevision`과 재조회한 `revision`이다. `nextRevision`은 교체할 루트 파일의 내용 버전이다.
- LC02에서 같은 요청 ID의 **처리 결과를 다시 찾는 동작**과 이전 판에 대한 **중복 쓰기를 막는 동작**은 다르다. 실험에서는 후자를 확인했다. LC03에서는 새로 읽은 판을 사용해 두 번째 값을 편집할 수 있었다. 다른 부품이 먼저 추가된 경우의 재합성은 별도 검증한다.
- [모델 문서](../../../../../packages/engine/src/modeling/project-document.ts)에 바뀐 파일의 텍스트와 이전 지문을 명시해 건넨 단계는 실험자가 연결했다. 두 변경을 따로 적용하지 않았으므로 취소 시 최초 길이로 돌아간다. 화면이 덮여도 허용하는 정책과 문서 이력을 몇 건으로 남길지는 별도 결정이다.

## 관찰할 수 있는 경로

| 경로 | 확인한 범위 | 적용할 때 남는 점 |
| --- | --- | --- |
| [CLI의 Node 호스트](../../../../../packages/cli/src/node.ts) | `localEnvironment(folder).subscribeFile('project.yaml')`의 `next()`를 두 편집 뒤 각각 확인했다. 이름을 50 ms 간격으로 감시하며 통지를 합칠 수 있다. | 프로젝트 바로 아래 파일만 받는다. [watch 명령](../../../../../packages/cli/src/watch.ts)은 세션의 사건·개체를 구독한다. 파일 통지는 재검사 계기다. 모듈 집합과 잠금표, 문서 반영과 프레임 표시를 보증하지 않는다. |
| [데스크톱 폴더 호스트](../../../../../desktop/project.cjs) | `openNative`는 읽은 파일을 다시 검사한 뒤 `release`한다. 같은 TALUS 폴더를 재선택해 루트를 읽었을 때 `activate`는 `project.document`, 이어진 `watch`는 `project.expired`로 거절됐다. | 활성화에는 `everlight.project.json`과 읽어 둔 월드 진입점이 필요하다. 일반 [에디터의 갱신](../../../../../packages/editor/src/host/projects.ts)은 통지를 85 ms 모아 [월드 원본](../../../../../packages/editor/src/model/reconcile.ts)을 대조한다. 모델 단독 폴더에는 월드 없는 수명이 필요하다. |
| [Live World CLI](../../../../../packages/cli/src/live-world.ts) · [로컬 호스트](../../../../../examples/multi-world-runtime/serve.mjs) · [에디터 클라이언트](../../../../../packages/editor/src/live-world/client.ts) | 세션 파일을 통해 로컬 소유자에게 명령을 전달한다. 웹소켓에서 요청 번호로 응답을 연결하고 마지막 프레임을 새 구독자에게 보낸다. 기존 회귀에서 대체 전송으로 같은 실행의 명령과 세대 검사를 확인했다. | 등록된 명령은 `WorldCommand`다. 재사용 후보는 소유자 접근, 요청 상관관계, 현재 결과 구독과 종료 처리다. 연결 토큰과 월드 제어 권한을 모델이나 UI에 전달하지 않는다. |

## 실제 MCP 도구 목록

[로컬 MCP](../../../../../scripts/runtime-mcp.mjs)에 표준 입출력으로 초기화 후 `tools/list`를 보냈다. 기본 모드 13개, `--interface` 플레이어 모드 4개, 부모 IPC와 `EVERLIGHT_INTERFACE_CHANNEL=1`을 제공한 모드 18개였다. 마지막 모드는 목록만 확인했다. 기본 모드의 `everlight.run`에 실제 `talus.model.json`을 보내면 `kind`에서 `schema.invalid`가 발생했다. `runtime` 선언을 요구한다. [플레이어·연결형 인터페이스](../../../../../scripts/runtime-interface.mjs)는 대상 조회·행동·결과 확인 등을 제공한다. 세 목록에 열린 모델·위젯 문서를 직접 편집하는 도구는 없었다.

기존 회귀 19개가 통과했다. Node 자식 프로세스의 CLI·MCP, 폴더 호스트, 메모리 문서와 실제 파일에서 확인한 결과다. Electron 창, 브라우저, GPU, 실제 외부 Codex 대화 중 전달 시점, 인증된 게임과의 소켓 왕복은 이 실험에서 측정하지 않았다. LC07·08의 사용 경험은 별도 실기로 검증해야 한다.

## 02에서 결정할 일

1. **소유자 선택.** 디스크를 기준으로 할 때는 변경 통지를 받은 뒤 완전한 참조 집합을 다시 검사해 같은 문서에 적용한다. 저장 전 작업본 유지, 대상별 이력과 요청별 결과 조회가 필요하다면 현재 문서에 직접 변경을 전달할 경로를 비교한다. 양쪽 모두에서 동일 변경을 적용하지 않는다.
2. **후속 요청.** “30cm 줄여 줘”는 최신 문서를 읽고 한 번 계산해 절대 치수로 제안한다. 재전송이 필요한 경우 같은 의도인지 확인할 요청 기록의 소유자와 보존 범위를 정한다. 일반 대화가 도착한 뒤에도 작업 중이던 부품이 먼저 붙을 수 있다.
3. **표시와 편집의 독립성.** 전체 화면은 늦어지면 최신 결과로 따라잡는다. 한 번의 저장이 끝난 시각, 문서가 바뀐 시각, 실제 장치 확인은 따로 조회한다. 대화 한 건이나 화면 한 장이 끝날 때마다 다음 편집을 막지 않는다.
