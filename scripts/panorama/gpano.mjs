import { bearing } from './sphere.mjs'

// Insert a standard XMP APP1 packet before the scan. All attribute values
// come from numeric camera parameters, never from external world text.
export function annotate(jpeg, size, { yaw, pitch, fov }) {
  if (jpeg.readUInt16BE(0) !== 0xffd8 || ![size, yaw, pitch, fov].every(Number.isFinite))
    throw Error('파노라마 JPEG와 촬영 정보를 확인하세요.')
  const fields = {
    UsePanoramaViewer: 'True',
    ProjectionType: 'equirectangular',
    FullPanoWidthPixels: size * 4,
    FullPanoHeightPixels: size * 2,
    CroppedAreaImageWidthPixels: size * 4,
    CroppedAreaImageHeightPixels: size * 2,
    CroppedAreaLeftPixels: 0,
    CroppedAreaTopPixels: 0,
    PoseHeadingDegrees: 0,
    InitialViewHeadingDegrees: bearing(yaw).toFixed(5),
    InitialViewPitchDegrees: ((pitch * 180) / Math.PI).toFixed(5),
    InitialHorizontalFOVDegrees: (
      (360 / Math.PI) *
      Math.atan(2.4 * Math.tan((Math.PI * fov) / 360))
    ).toFixed(5),
  }
  const packet = Buffer.from(
    'http://ns.adobe.com/xap/1.0/\x00' +
      '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
      '<rdf:Description rdf:about="" xmlns:GPano="http://ns.google.com/photos/1.0/panorama/" ' +
      Object.entries(fields)
        .map(([k, v]) => 'GPano:' + k + '="' + v + '"')
        .join(' ') +
      '/></rdf:RDF></x:xmpmeta>',
  )
  const tag = Buffer.alloc(4)
  tag.writeUInt16BE(0xffe1)
  tag.writeUInt16BE(2 + packet.length, 2)
  // Leave an existing JFIF APP0 immediately after SOI.
  const offset = jpeg.readUInt16BE(2) === 0xffe0 ? 4 + jpeg.readUInt16BE(4) : 2
  return Buffer.concat([jpeg.subarray(0, offset), tag, packet, jpeg.subarray(offset)])
}
