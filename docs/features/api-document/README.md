# API Document

[피처 목록](../README.md) · [엔진 사용법 찾기](../../../rules/engine-usage/README.md) · [결정 이력](../../records/history.ko.md#엔진-사용법-조회)

**현재 사용법은 [정식 해안 가이드](../../guides/rendering/shore.ko.md)와 [CLI 명령 설명](../../../packages/cli/guides/commands.ko.md#가이드에서-예제의-실행-근거까지-따라가기)에서 확인한다.** [05 교차 검증](v2/review.ko.md)에 검색 결과와 실행 근거, 실제 에이전트 비교의 한계를 나눠 기록했다.

[VAST WILDERNESS](../../guides/rendering/wilderness.ko.md)는 대규모 인스턴싱, 식생 군락, 거리 전환, 가시성, 캐시, 잎의 표현과 떨림, 성능 측정을 다룬다. 영어 기술어 `incremental upload`로 찾으면 `farSpace.changedWords`의 입력 단위와 [실제 장면의 호출 및 제출 기록](../../../packages/cli/guides/commands.ko.md#vast-wilderness에서-대규모-식생-배치와-부분-전송-찾기)을 비교할 수 있다.

[BASALT REACH](../../guides/rendering/basalt.ko.md)는 `shader pass bindings`로 찾는 실행 예제와 `stable instance slots`로 찾는 [카메라 회전 전후의 전송 기록](../../../packages/cli/guides/commands.ko.md#basalt-reach에서-셰이더-연결과-회전-비용-찾기)을 제공한다. [별도 제안](../engine-skills/basalt-reach-proposal.ko.md)에 제작 에이전트가 소스로 확인해야 했던 지점과 CLI에서 더 보여줄 정보를 정리했다.

저장소 루트에서 `npm run build:core`로 색인을 만든 뒤 아래 순서로 조회한다.

```sh
node --import tsx packages/cli/src/main.ts find guide 'temporalResolve' --limit 3
node --import tsx packages/cli/src/main.ts describe guide 'rendering/shore#resolve'
node --import tsx packages/cli/src/main.ts find example --api '@everlight/rendering/features#terrain'
node --import tsx packages/cli/src/main.ts describe example calm,shore@base,shore@default --json
```

`calm`도 지형 검색에 나온다. 공통 함수에 호출이 있지만 이 입력은 `ground`를 생략해 그 경로가 `excluded`다. 기본 빌드에서 검사 결과는 `unverified`다. 실제 계획과 두 프레임 제출을 대조하려면 [검사 결과를 넣어 다시 빌드](v2/review.ko.md#rebuild)한다.

## 설계와 개발 기록

| 문서 | 읽을 때 |
| --- | --- |
| [v1 제안서](v1/proposal.ko.md) · [구현과 검증](v1/README.md) | 공개 함수, 메서드, 타입과 가이드를 현재 CLI에서 조회한다. DESK WAR에서 발견한 문제와 실제 구현이 제안에서 달라진 점을 확인한다. |
| [v2 제안서](v2/proposal.ko.md) | Passage에서 드러난 합성 정보의 빈틈을 예제, 위키와 기존 CLI로 채우는 방안을 검토한다. |
| [v2 해안 가이드 초안](v2/shore.ko.md) · [조회와 합성 실험](v2/verification.ko.md) | 기존 예제로 검은 모래 해안을 구성하고, 가이드 한 편이 검색 결과에 미치는 영향과 시간축 복원 교체를 재현한다. |
| [v2 단계별 개발 계획](v2/development.ko.md) · [모드별 프롬프트](v2/prompt.ko.md) | [02 통합 계약](v2/contract.ko.md), [03 구현과 검증](v2/evidence.ko.md), [05 최종 판정](v2/review.ko.md)을 대조한다. |
| [v2 진행 기록](v2/progress.ko.md) · [01 Passage 합성 정보 조사](v2/analysis.ko.md) · [대조 자료](v2/baseline.json) | 기존 CLI가 찾은 단서, 예제 호출이 누락된 원인, 실제 합성 실패 세 가지와 성공 조건을 재현한다. |
| [04A에서 왜 예제 조회로 이어지지 않았나](v2/discovery.ko.md) · [원자료 대조](v2/discovery.json) | 도움말과 함께 받은 검색 결과, 다음에 연 파일, 당시 배포본의 응답을 비교하고 CLI와 스킬이 각각 필요한 지점을 짚는다. |

v1과 v2는 문서의 구분이다. 예제 조회에는 형식 3 색인이 필요하다. [04A 실측](v2/measurements.ko.md)은 20회 한도에서 18칸 중 16칸을 판정했다. [시도별 요약](v2/measurements.json)에서 동작과 근거 판정을 구분한다. 이 실험에서 에이전트는 예제 조회 명령을 사용하지 않아 해당 명령이 과제 성공률을 높였는지는 알 수 없다.

## 함수 조회와 평가

[컴파일 타임 역량 탐색](../capability-discovery/README.md)과 [기존 평가](../capability-discovery/evaluation.ko.md)는 v1 이전의 함수 조회를 다룬다. 그 이후 API와 가이드를 묶은 결과는 다음 기록에서 확인할 수 있다.

### 규모와 비용

[v1 색인의 크기와 빌드·조회 비용](v1/README.md#규모와-비용)은 당시의 작업 트리에서 측정한 값이다.

### 처음 보는 AI로 시험

[v1 양봉 게임 시험](v1/README.md#처음-보는-ai로-시험)은 새 게임 한 건의 결과다. [v2 평가안](v2/proposal.ko.md#evaluation)은 처음 보는 조합을 다른 과제에 적용할 수 있는지도 측정한다.
