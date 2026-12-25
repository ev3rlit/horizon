/** What an agent typed while solving the evaluation tasks without a lookup
 * (artifacts/capability-eval/baseline-codex-A), and the functions that answer
 * it. Any one of them counts. Add queries from recorded runs only. */
export const searches: [query: string, answers: string[]][] = [
  ['cooldown|throttle', ['gameplay#cooldown', 'composition#gameTick']],
  ['delay\\(|wait\\(', ['composition#wait', 'composition#after']],
  ['oldest|replaceOldest', ['composition#stack']],
  ['oldest|stack|buff\\b|modifier', ['composition#stack', 'composition#boost']],
  ['replaceOldest|oldest|stackLimit|maxStacks', ['composition#stack']],
  ['stack|boost', ['composition#stack', 'composition#boost']],
  ['crossBelow|crossesBelow|onEnter|risingEdge', ['composition#below']],
  ['whenChanged|onChange|crossing|enters\\(|becomes\\(', ['composition#below', 'composition#changed']],
  ['below|decrease|increase|subtract', ['composition#below', 'composition#increment']],
  ['increment|decrement|sub |minus', ['composition#increment']],
  ['related\\(|relation\\(', ['composition#related', 'composition#relation']],
  ['Math.log\\(|"ln"|"log"', ['composition#primitive']],
  ['sqrt|logarithm', ['composition#primitive']],
  ['eventValue', ['composition#payload']],
  ['eventValue|payload', ['composition#payload']],
  ['otherwise|branch|ifElse|choose|guard|condition|unless', ['composition#guard', 'composition#choose']],
  ['when\\(|branch\\(|ifElse\\(', ['composition#guard', 'composition#choose', 'composition#when']],
  ['weighted|random', ['composition#weighted', 'composition#chance']],
  ['now\\(|clock\\(|time\\(|delay\\(|after\\(', ['composition#gameTick', 'composition#after']],
  ['ensure\\(|atLeast\\(|trySend\\(', ['composition#ensure']],
]
