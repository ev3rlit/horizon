# Virtualized Field System

**05 Ultra 통과 · 2027-01-01**　[최종 교차 검증](final.ko.md) · [진행 기록과 검증 범위](progress.ko.md#final) · [피처 목록](../README.md) · [결정 이력](../../records/history.ko.md#virtualized-field)

[03 구현](progress.ko.md#implementation) 이후 [04A·04B](progress.ko.md#improvement)에서 첫 개선을 마쳤고, [04C](progress.ko.md#incremental)에서 관측 복사를 줄였다. [04D](progress.ko.md#writes)에서 소유자가 변경 위치를 기록하고 필요한 시점에 내용 해시와 상위 요약을 계산하도록 바꿨다. CPU 수송 포함 틱 p95의 5회 중앙값은 **30.23 → 16.72 → 5.27 → 2.08 ms**였다. 마지막 변경안 C3가 8 ms 목표와 여섯 경로의 회귀 조건을 충족했다. [05](final.ko.md)에서 저장 경계를 수정한 뒤 같은 조건으로 측정한 수송 포함 틱은 **2.09 ms**였다. 여섯 경로가 절대 예산과 회귀 기준을 충족했다. [GPU 타일 재진입 지연과 첫 측정의 변동](final.ko.md#timing)은 별도로 기록했다.

**가상화된 필드를 공통 기반으로 삼아 Radiance, Matter, Particle, Physics, Cloud와 Volumetric Field를 발전시킨다.** 각 도메인은 자기 상태와 변화 법칙을 맡는다. 다른 도메인은 필요한 위치·시각·정밀도를 지정해 그 상태를 읽고, 상태를 바꿀 때는 누가 무엇을 주고받는지 선언한다.

바람에 일어난 모래를 가까이서는 알갱이로, 멀리서는 먼지로 본다. 머리 위로 구름이 지나가면 먼지를 통과하는 빛이 달라진다. 카메라가 돌아서도 모래는 계속 가라앉는다. [여섯 도메인의 역할](proposal.ko.md#domains)과 [이 과정을 함께 검증하는 방법](proposal.ko.md#acceptance)을 제안서에 정리했다.

### 05 · 최종 교차 검증

[저장과 복구 수정](final.ko.md#boundary) · [A0~A4](final.ko.md#coverage) · [실제 장치와 선형 출력](final.ko.md#optics) · [검증 재현](final.ko.md#replay)

### 04D · 쓰기 경로

[공통 확정 절차](writes.ko.md) · [활성 구역 직접 수송](writes.ko.md#direct) · [타일 편집 세부 계측](writes.ko.md#profile) · [공식 5회 결과와 재현](progress.ko.md#writes) · [인수 조건](acceptance.ko.md#writes) · [실행 요청](prompt.ko.md#writes)

### 04C · 증분 상태와 관측

[소유자와 관측자 계약](incremental.ko.md) · [구현과 측정 기록](progress.ko.md#incremental) · [추가 인수 기준](acceptance.ko.md#incremental) · [실행 요청](prompt.ko.md#incremental)

### 02 Max · 통합 설계

한 원천을 여러 표현으로 읽고, 상태는 한 소유자가 같은 시계에서 함께 확정한다. 화면의 해상도와 관측자가 달라져도 물리적 판정과 모래의 위치별 질량은 유지한다.

| 설계 | 먼저 확인할 내용 |
| --- | --- |
| [공통 계약과 공개 API](contract.ko.md) | [01의 다섯 쟁점에 대한 결정](contract.ko.md#decisions), Entity·Collection·Field, 연산 합성과 IR |
| [관측과 실행](runtime.ko.md) | 판정과 오차, 쓰기 권한, 전송 중인 양, 월드 격리, 저장·복원과 기기별 실행 |
| [여섯 도메인의 결합](coupling.ko.md) | 접촉에서 퇴적과 광학 관측까지, 구름 이동, 흡수열과 상변화의 되먹임 |
| [인수 시험과 예산](acceptance.ko.md) | [고정 입력](acceptance.cases.json), 실패 대조군, 장치별 성능 목표와 개선 한도 |
| [개발 계획](development.ko.md) | 패키지별 책임, 단계별 선행 조건과 검증 경로, [04 측정](prompt.ko.md#improve)과 [05 최종 검증](prompt.ko.md#verify) |

### 01 Ultra · P0~P4 전체 분석

[전체 결론과 네 대안](analysis.ko.md#alternatives)에서 [설계 쟁점](analysis.ko.md#decisions)을 도출했다. 같은 1 kg 모래라도 저장과 재시도의 경계에 따라 복원한 양이 달라졌다. 관측이 맞는지와 상태가 보존되는지를 따로 검증해야 한다.

| 분석 | 확인할 내용 |
| --- | --- |
| [전체 아키텍처](analysis.ko.md) | 세 관점과 공통 의미, 기존 합성으로 풀 수 있는 범위, 권장 방향과 실패 조건 |
| [기존 엔진](analysis-engine.ko.md) | 공식 CLI·공개 API·IR·컴파일러·실행 경로·사용 사례와 재사용 판정 |
| [수학적 기반과 연산](analysis-algebra.ko.md) | [§8 후보 70개](analysis-algebra.ko.md#inventory)와 [기본 연산 심사](analysis-algebra.ko.md#primitive) |
| [여섯 도메인](analysis-domains.ko.md) | 상태 소유자, 세 가지 상호작용, 열과 수분의 되먹임과 장기 확장 |
| [가상화와 실행 비용](analysis-runtime.ko.md) | 저장과 퇴출, 수치해법, 장치 한계와 [10만~10억 입자 비용](analysis-runtime.ko.md#scale) |
| [실험과 검증 한계](analysis-evidence.ko.md) | [재현 순서](analysis-evidence.ko.md#run), [두 셀의 부분 저장](analysis-evidence.ko.md#storage), [실측 자료](analysis-cost.json) |

### 제안과 첫 검토

| 문서 | 내용 |
| --- | --- |
| [개정 제안서](proposal.ko.md) | [엔진의 역할 분담](proposal.ko.md#s4) · [읽기와 상태 변경](proposal.ko.md#s10) · [P0~P4](proposal.ko.md#s27) · [검증 기준](proposal.ko.md#s28) |
| [첨부 원문](original.ko.txt) | 사용자가 제공한 파일의 바이트를 그대로 보존한 사본 |
| [아키텍처와 구현 리뷰](review.ko.md) | 현재 기능과 겹치는 부분, 도메인별 책임, 설계에서 먼저 풀 문제와 권장 순서 |
| [CPU 검산과 재현 방법](verification.ko.md) | 이류·안개·기울기·관측·타일·시계·입자 수의 검산과 [구름·대기 시험](verification.ko.md#cloud) |

### 첫 검증 순서

1. **공통 규칙**　P0부터 원본의 소유자, 단위와 좌표, 관측 범위, 시간과 보존 의무를 정한다. 기존 Field·Operation·Execution·Observation·Virtualized Representation을 재사용한다.
2. **안개와 빛**　같은 소광장을 읽더라도 광선이 끝나는 깊이에 따라 필요한 정밀도가 달라진다. 가시성 판정이 바뀌는 경계에서 검증한다.
3. **모래와 접촉**　입자 수와 표시 해상도를 바꾸고 화면을 비운 뒤에도 지표와 공중의 물질량, 퇴적 위치, 저장 후의 상태가 일치하는지 확인한다.

01의 실측과 독립 대조는 당시 작업 트리를 기준으로 한다. 02의 성능 예산은 목표치다. [03 구현 범위](progress.ko.md#implementation), [04D 개선 판정](progress.ko.md#writes)과 [05 최종 결과](final.ko.md)를 구분해 기록한다.
