---
id: guides/semantic-input
kind: guide
parent: guides
title: 키와 장치를 의미 입력에 연결하기
summary: 장치와 채널을 확인하고 같은 점프 의도를 파일과 허용된 로컬 세션에서 검증한다.
keywords: [semantic input, input mapping, input replay, 입력, 키보드, 게임패드, 입력 주입, 입력 추적, 매핑, 리플레이]
related: [fundamentals/execution-boundary]
guideRefs: [gameplay/semantic-input#mapping, gameplay/semantic-input#session]
tests: [tests/semantic-tools.test.ts, tests/semantic-telemetry.test.ts, packages/editor/tests/semantic-input.mjs]
---

1. `everlight find guide 'semantic input'`으로 [두 장치의 점프 예제](../../../../docs/guides/gameplay/semantic-input.ko.md)를 찾는다. `everlight describe api 'everlight-engine/input#compile,everlight-engine/device#keyboard'`와 `everlight get schema semantic-input --json`으로 현재 공개된 선언을 확인한다.
2. `everlight get input-device`로 등록된 명세를 보고 `everlight validate input -f input.json`과 `everlight inspect input-plan -f input.json`으로 프로젝트의 활성 조건과 충돌을 확인한다. `input-action`은 입력 의도다. 실제 게임 명령의 실행 가능 여부는 게임이 판단한다.
3. 장치나 게임을 조작할 필요가 없으면 가이드처럼 파일에서 격리 실행한다. 실행 중 자료가 꼭 필요하면 소유자가 지정한 로컬 세션과 세대를 함께 사용한다. 읽기 권한만으로 입력을 주입할 수 없다.
4. [도구 연동 시험](../../../../tests/semantic-tools.test.ts)처럼 확정 시각과 판본을 맞추고 두 장치 각각에서 같은 발동 사건을 확인한다. 원인 추적을 허용한 세션에서만 `trace input`으로 원시 사건과 매핑을 대조한다. 재생 결과와 실제 게임의 승인 여부는 따로 확인한다.
