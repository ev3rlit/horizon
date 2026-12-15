import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { rename, rm } from 'node:fs/promises'
import { join } from 'node:path'

function tool(name, args, dir) {
  return execFileSync(name, args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
}
export function checkTools() {
  const version = tool('ffmpeg', ['-version']).split('\n')[0]
  tool('ffprobe', ['-version'])
  if (!/\blibx264\b/.test(tool('ffmpeg', ['-v', 'error', '-encoders'])))
    throw Error('libx264가 있는 FFmpeg가 필요합니다.')
  return version
}
// A multi-world reel can contain gigabytes of single-use PNGs. Pipe
// each verified frame to the encoder with backpressure. File sequences
// and live streams share the same colour transform and ffprobe checks.
async function streamFrames(args, dir, produce) {
  const child = spawn('ffmpeg', args, { cwd: dir, stdio: ['pipe', 'ignore', 'inherit'] })
  let failure
  const closed = new Promise((resolve) => {
    child.on('error', (error) => {
      failure = error
    })
    child.stdin.on('error', (error) => {
      failure = error
    })
    child.once('close', resolve)
  })
  try {
    await produce(async (bytes) => {
      if (failure) throw failure
      await new Promise((resolve, reject) =>
        child.stdin.write(bytes, (error) => (error ? reject(error) : resolve())),
      )
    })
    child.stdin.end()
    const result = await closed
    if (failure) throw failure
    if (result !== 0) throw Error('FFmpeg 인코딩 실패 · ' + result)
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await closed
  }
}
export async function encode(
  dir,
  { width, height, fps, start, end, stride },
  version,
  { pattern = 'frames/%06d.png', destination = join(dir, 'sequence.mp4'), proxy, produce } = {},
) {
  const count = end - start
  if (stride !== 1 || width % 2 || height % 2)
    throw Error('MP4는 짝수 해상도와 연속 프레임이 필요합니다.')
  const [w, h] = proxy ?? [width, height]
  if (
    ![w, h].every((v) => Number.isSafeInteger(v) && v > 0 && v % 2 === 0) ||
    w > width ||
    w * height !== h * width
  )
    throw Error('미리보기는 같은 종횡비의 짝수 해상도로만 줄일 수 있습니다.')
  // Downsample the original RGB once, never a previously encoded movie.
  // Bound the GOP for frequent random access in the offline profile viewer.
  const scale = proxy ? `w=${w}:h=${h}:flags=lanczos:` : ''
  const temp = 'sequence-' + randomUUID() + '.mp4'
  const path = join(dir, temp)
  try {
    const args = [
      '-loglevel',
      'error',
      '-xerror',
      '-n',
      '-framerate',
      String(fps),
      ...(produce
        ? ['-f', 'image2pipe', '-vcodec', 'png', '-i', 'pipe:0']
        : ['-start_number', String(start), '-i', pattern]),
      '-frames:v',
      String(count),
      '-an',
      '-vf',
      'scale=' +
        scale +
        'out_color_matrix=bt709:in_range=pc:out_range=tv,format=yuv420p,setparams=range=tv:color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709',
      '-colorspace',
      'bt709',
      '-color_trc',
      'iec61966-2-1',
      '-color_primaries',
      'bt709',
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      ...(proxy ? ['20', '-g', String(fps)] : ['14']),
      '-movflags',
      '+faststart',
      temp,
    ]
    if (produce) await streamFrames(args, dir, produce)
    else tool('ffmpeg', args, dir)
    const { streams } = JSON.parse(
      tool(
        'ffprobe',
        [
          '-v',
          'error',
          '-count_frames',
          '-show_entries',
          'stream=codec_name,nb_read_frames,width,height,avg_frame_rate,duration,pix_fmt,color_range,color_space,color_transfer,color_primaries',
          '-of',
          'json',
          temp,
        ],
        dir,
      ),
    )
    const stream = streams[0]
    if (
      streams.length !== 1 ||
      stream.codec_name !== 'h264' ||
      stream.color_space !== 'bt709' ||
      stream.color_primaries !== 'bt709' ||
      stream.color_transfer !== 'iec61966-2-1' ||
      stream.color_range !== 'tv' ||
      stream.pix_fmt !== 'yuv420p' ||
      stream.width !== w ||
      stream.height !== h ||
      stream.avg_frame_rate !== fps + '/1' ||
      Number(stream.nb_read_frames) !== count ||
      !Number.isFinite(Number(stream.duration)) ||
      Math.abs(Number(stream.duration) - count / fps) > 0.00001
    )
      throw Error('인코딩한 영상의 크기, 색 정보, 길이 또는 프레임 수가 다릅니다.')
    const digest = createHash('sha256')
    for await (const part of createReadStream(path)) digest.update(part)
    const sha256 = digest.digest('hex')
    await rename(path, destination)
    return { version, stream, sha256 }
  } finally {
    await rm(path, { force: true })
  }
}
