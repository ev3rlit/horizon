const path = require('node:path')
const { pathToFileURL } = require('node:url')

// Resolve exactly one document for both the Vite launcher and the trusted main frame.
// Command line switches never provide an origin or a path to the renderer.
function entry(args, packaged) {
  const editor = args.includes('--editor')
  const player = args.includes('--player')
  if (editor && player) throw new Error('--editor와 --player 중 하나를 선택하세요.')
  const root = path.resolve(__dirname, '..', editor ? 'packages/editor' : '.')
  const mode = editor ? 'editor' : player ? 'player' : 'studio'
  const page = player ? 'player.html' : 'index.html'
  const dev = !packaged && args.includes('--everlight-dev')
  const override = dev && editor && args.find((arg) => arg.startsWith('--editor-port='))
  const port = override ? override.slice('--editor-port='.length) : editor ? '5743' : '5173'
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)
    throw new Error('에디터 개발 포트는 1~65535 정수여야 합니다.')
  const location = dev
    ? new URL('http://127.0.0.1:' + port + '/' + page)
    : pathToFileURL(path.join(root, 'dist', page))
  return { mode, port: Number(port), configFile: path.join(root, 'vite.config.ts'), location }
}
module.exports = { entry }
