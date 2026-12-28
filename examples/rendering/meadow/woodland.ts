/** Four broadleaf crowns, then four pines, in square cells read from the top left.
 * The offline bake in bake-woodland.mjs projects its roots at (0.5, 0.99).
 */
export async function woodlandAtlas(): Promise<HTMLCanvasElement> {
  const image = new Image()
  image.src = new URL('./woodland.png', import.meta.url).href
  await image.decode()
  const atlas = document.createElement('canvas')
  atlas.width = image.naturalWidth
  atlas.height = image.naturalHeight
  const context = atlas.getContext('2d')
  if (!context) throw new Error('Unable to create the woodland texture')
  context.drawImage(image, 0, 0)
  return atlas
}
