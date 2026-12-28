/** Four broadleaf rows, then four conifers. Each contains eight azimuths and a top view.
 * The 9x9 atlas keeps one padding row. Its side projections have roots at (0.5, 0.99).
 */
export async function textureCanvas(url: URL): Promise<HTMLCanvasElement> {
  const image = new Image()
  image.src = url.href
  await image.decode()
  const atlas = document.createElement('canvas')
  atlas.width = image.naturalWidth
  atlas.height = image.naturalHeight
  const context = atlas.getContext('2d')
  if (!context) throw new Error('Unable to create the woodland texture')
  context.drawImage(image, 0, 0)
  return atlas
}

export async function woodlandAtlas() {
  const [wood, oblique, bark, normals, ground, aerial, litter, cuticle, veins, skeleton] =
    await Promise.all([
      textureCanvas(new URL('./woodland.png', import.meta.url)),
      textureCanvas(new URL('./oblique.png', import.meta.url)),
      textureCanvas(new URL('./bark_brown_01_diff_1k.jpg', import.meta.url)),
      textureCanvas(new URL('./bark_brown_01_nor_gl_1k.jpg', import.meta.url)),
      textureCanvas(new URL('./leafy_grass_diff_1k.jpg', import.meta.url)),
      textureCanvas(new URL('./aerial_grass_rock_diff_2k.jpg', import.meta.url)),
      textureCanvas(new URL('./forrest_ground_01_diff_1k.jpg', import.meta.url)),
      textureCanvas(new URL('./cuticle.webp', import.meta.url)),
      textureCanvas(new URL('./veins.webp', import.meta.url)),
      fetch(new URL('./skeleton.bin', import.meta.url)).then(async (response) => {
        if (!response.ok) throw new Error('Missing tree skeleton')
        return new Float32Array(await response.arrayBuffer())
      }),
    ])
  return { wood, oblique, bark, normals, ground, aerial, litter, cuticle, veins, skeleton }
}
