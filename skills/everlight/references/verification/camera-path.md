---
id: verification/camera-path
kind: verification
parent: verification
title: 고정 구도와 이동 구간 대조
summary: 입력을 하나씩 바꿨다 복원하고 경로별 제출 간격과 GPU 표본의 범위를 구분한다.
keywords: [moving camera profiling, camera path, editor restore, frame intervals, pixel difference, 원복, 에디터, 이동 구간, 프레임 간격]
related: [guides/basalt-reach, verification/gpu-frames, verification/rendering]
guideRefs: [rendering/basalt#measurement]
exampleRefs: [basalt-reach]
tests: [tests/everlight-skill-basalt.test.mjs, examples/rendering/basalt/verify.mjs]
---

[D22의 검사 절차와 원자료](../../../../examples/rendering/basalt/verification.ko.md)처럼 세 질문을 나눈다.

1. **무엇이 제출되는가?** `find example basalt --json`에서 `variants`를 확인한다. 이름만 조회하면 기본 변형만 열린다. `describe example basalt-reach@default,basalt-reach@turn,basalt-reach@crossing --json --read-only`로 세 입력을 나란히 놓는다. 검사 장치와 상태를 확인한다. 기록 장치의 `crossing`은 선택된 시점의 제출을 보여 준다. 이동 내내 화면이 안정적인지는 별도로 관찰한다. 월드의 이삭 1,643,012개와 첫 구도의 제출 인스턴스 58,594개는 단위가 다르다. 하나의 뿌리가 여러 패스에 참여할 수 있다.
2. **바꾼 입력을 되돌릴 수 있는가?** 에디터에서 시각과 카메라를 고정하고 [높이 선언](../../../../examples/rendering/basalt/level.ts)의 `plumeHeight`만 1번에서 1 → 0.65 → 1, 2번에서 1 → 1.40 → 1 순으로 바꾼다. 바람은 별도로 HUD를 숨기고 `B`로 껐다 켠다. [화면 대조](../../../../examples/rendering/basalt/verify.mjs)에서는 RGB 중 한 채널이라도 3단계 넘게 변한 픽셀이 0.1%를 넘는지, 원복 후 채널 평균 절대 오차가 0.1 미만인지 확인한다. 작은 잔차도 기록한다. 정상 작동과 시각적 완성도는 따로 평가한다.
3. **어느 구간이 느린가?** 같은 기기에서 WebGPU와 WebGL 2를 FHD·4K 원본으로 순차 실행한다. 캔버스와 내부 크기를 모두 기록한다. D22는 `P`를 켜고 1번에서 60프레임 예열 후 180개 제출 간격을 모은다. 4번에서 720개를 따로 모으고 시작과 끝의 좌표 및 장면 시각을 남긴다. 녹화는 분리한다. 다른 속도의 기기에서는 같은 수의 표본이 다른 구간을 덮을 수 있다.

FPS는 `1000 × 간격 수 / 총 밀리초`, P95는 오름차순에서 `ceil(0.95 × 간격 수)`번째 값이다. 최대 간격도 함께 본다. 제출 간격과 실제 표시 간격은 다르다. `profile.gpu`와 `gpuSamples`는 고정 구도 측정 끝의 [GPU 시간 표본](gpu-frames.md)이다. 이동 구간의 GPU 평균이나 지속적인 60 FPS를 여기서 추론하지 않는다.

저장한 JSON을 검산하려면 `node --test tests/everlight-skill-basalt.test.mjs`를 실행한다. 새 장치에서는 위 검사 절차대로 빌드와 실측을 다시 한다. 화면 결함은 같은 경로의 영상과 근접 캡처로, 관객 반응은 처음 보는 사람이 직접 보고 한 말로 확인한다.
