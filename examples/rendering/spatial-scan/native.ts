import { nativeSize } from '@everlight/rendering/tracing'

/** Active sensor pixels, independent of CSS, host and output mode. */
export const scanSizes = Object.freeze([
  nativeSize(1280, 1920),
  nativeSize(2582, 1080),
  nativeSize(1400, 1960),
] as const)

/** An explicit request must never silently select another graphics API. */
export function scanWebAPI(api: string | null) {
  if (api !== null && api !== 'webgpu' && api !== 'webgl2')
    throw new RangeError('이 화면에서 지원하지 않는 그래픽 API입니다. WebGPU 또는 WebGL 2를 선택하세요.')
  return api
}
