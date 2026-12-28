/** Only the four paired scenes have a fixed reference placement. Other gallery entries keep
 * their normal renderer even if the user follows a link with the comparison flag. */
export function farComparison(id: number, query: URLSearchParams) {
  return query.get('far') === '1' && [1, 7, 8, 20].includes(id)
}

/** Hold the comparison grid stable when the browser moves, resizes, or changes density. */
export function comparisonSize(height: number): [number, number] {
  return height === 2160 ? [3840, 2160] : [1920, 1080]
}
