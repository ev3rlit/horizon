const files = import.meta.glob('../../worlds/*.json', {
  eager: true,
  query: '?raw',
  import: 'default',
}) as Record<string, string>
export const catalog = Object.fromEntries(
  Object.entries(files).map(([path, text]) => [path.split('/').pop()!, text]),
)
