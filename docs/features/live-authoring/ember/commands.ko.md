# EMBER 모터사이클 조립

[영상 열기](assembly.mp4) · [촬영용 명령 도구](parts.mts) · [편집 가능한 최종 원본](ember.model.package)

이 영상은 실제 외부 명령을 보낸 시각과 Live Canvas에서 결과가 보이는 프레임에 맞춰 왼쪽 터미널을 재구성했다. 오른쪽은 WebGPU 녹화이며 브레이크·엔진·체인·시트·전조등의 근접 장면은 같은 판의 선언을 같은 엔진에서 다른 카메라로 촬영했다. 53초부터는 완성품의 카메라 이동 장면이다. 음향은 넣지 않았다.

## 같은 조립 과정 재현하기

Node.js 24와 의존성이 설치된 Live Runtime 워크트리 루트에서 첫 터미널에 `npm run live:moto`를 실행하고 안내된 주소를 연다. 다른 터미널의 같은 경로에서 해당 실행기가 알려 준 `SESSION=...` 한 줄을 설정한다. 이 값은 녹화와 공유에서 제외한다. 다음 함수는 촬영용이다. 기존 [기본 예제](../../../guides/tools/live-runtime.ko.md#ember)의 다섯 조립 단계를 18개의 그룹으로 나누고, 기존 제작 함수와 내보내기를 사용한다.

```sh
ember() { node --import tsx docs/features/live-authoring/ember/parts.mts "$SESSION" "$@"; }
```

빈 모델에서 아래 순서대로 한 줄씩 실행한다. 마지막 명령은 기존 파일을 덮어쓰지 않는다. 기본 내보내기 경로에 파일이 있으면 저장을 거절한다.

```sh
ember add frontTyre
ember add rearTyre
ember add wheel
ember add frontBrake
ember add rearBrake
ember add frame
ember add fork
ember add shocks
ember add motor
ember add cylinders
ember add exhaust
ember add drive
ember add tank
ember add saddle
ember add sideCovers
ember saddle 840
ember add lamp
ember add handlebar
ember add mudguards
ember lamp 865
ember undo
ember redo
ember export
```

저장한 결과는 18개 그룹, 112개 배치다. 최종 시트 높이는 840 mm, 전조등 높이는 865 mm다. 완성된 선언을 바로 열려면 아래 명령을 사용한다.

```sh
npm run live:moto -- --open docs/features/live-authoring/ember/ember.model.package
```

## 영상 시각과 변경 결과

실행 시각은 제작 프로세스를 시작한 시각이다. 반영 시각은 오른쪽 화면이 바뀐 시각이며 내보내기는 저장 확인 시각이다. 두 시각 모두 영상 시작 기준으로 표시했다. 브라우저와 제작자의 세션 접속 정보는 담지 않았다.

| 실행 | 반영 | 명령 | 내용 | 그룹 | 배치 |
| --- | --- | --- | --- | ---: | ---: |
| 00:01.23 | 00:01.84 | `ember add frontTyre` | 앞 타이어 | 1 | 4 |
| 00:03.82 | 00:04.35 | `ember add rearTyre` | 뒤 타이어 | 2 | 8 |
| 00:05.97 | 00:06.52 | `ember add wheel` | 스포크 휠 | 3 | 16 |
| 00:08.12 | 00:08.70 | `ember add frontBrake` | 앞 브레이크 | 4 | 23 |
| 00:10.28 | 00:10.84 | `ember add rearBrake` | 뒤 브레이크 | 5 | 30 |
| 00:12.43 | 00:12.99 | `ember add frame` | 메인 프레임 | 6 | 37 |
| 00:14.58 | 00:15.12 | `ember add fork` | 프런트 포크 | 7 | 45 |
| 00:16.73 | 00:17.32 | `ember add shocks` | 리어 쇼크 | 8 | 52 |
| 00:18.88 | 00:19.52 | `ember add motor` | 엔진 하부 | 9 | 58 |
| 00:21.05 | 00:21.69 | `ember add cylinders` | 실린더 | 10 | 65 |
| 00:23.20 | 00:23.82 | `ember add exhaust` | 배기 시스템 | 11 | 72 |
| 00:25.37 | 00:25.95 | `ember add drive` | 구동 체인 | 12 | 75 |
| 00:27.52 | 00:28.17 | `ember add tank` | 연료 탱크 | 13 | 81 |
| 00:29.71 | 00:30.44 | `ember add saddle` | 가죽 시트 | 14 | 86 |
| 00:31.97 | 00:32.57 | `ember add sideCovers` | 사이드 커버 | 15 | 90 |
| 00:34.28 | 00:34.89 | `ember saddle 840` | 시트 높이 조정 | 15 | 90 |
| 00:36.58 | 00:37.19 | `ember add lamp` | 전조등 | 16 | 99 |
| 00:38.88 | 00:39.54 | `ember add handlebar` | 핸들바 | 17 | 108 |
| 00:41.18 | 00:41.80 | `ember add mudguards` | 머드가드 | 18 | 112 |
| 00:43.49 | 00:43.99 | `ember lamp 865` | 전조등 높이 조정 | 18 | 112 |
| 00:45.79 | 00:46.27 | `ember undo` | 전조등 조정 취소 | 18 | 112 |
| 00:48.09 | 00:48.57 | `ember redo` | 전조등 조정 재적용 | 18 | 112 |
| 00:50.39 | 00:50.87 | `ember export` | 모델 내보내기 | 18 | 112 |
