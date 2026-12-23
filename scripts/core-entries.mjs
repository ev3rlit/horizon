// Both the package builder and the public surface audit must include the
// executables and assets that exist only in the headless distribution.
export function coreEntries(manifest) {
  return {
    bin: {
      ...manifest.bin,
      'everlight-inspect': './scripts/inspect-game.mjs',
      'everlight-lsp': './scripts/language-server.mjs',
    },
    exports: {
      ...manifest.exports,
      './worlds/*.json': './worlds/*.json',
      './worlds/relief/*.r16.gz': './worlds/relief/*.r16.gz',
    },
  }
}
