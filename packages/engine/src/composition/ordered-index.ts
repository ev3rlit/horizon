// Path-copying AVL index. A candidate retains only the search paths it
// edits, so a failed batch can be discarded without restoring a journal.
export type Node<K, V> = { key: K; value: V; height: number; left: Tree<K, V>; right: Tree<K, V> }
type Tree<K, V> = Node<K, V> | undefined
function height(node: Tree<unknown, unknown>) {
  return node?.height ?? 0
}
function branch<K, V>(key: K, value: V, left?: Node<K, V>, right?: Node<K, V>): Node<K, V> {
  return { key, value, left, right, height: 1 + Math.max(height(left), height(right)) }
}
function rotateLeft<K, V>(root: Node<K, V>) {
  const child = root.right!
  return branch(child.key, child.value, branch(root.key, root.value, root.left, child.left), child.right)
}
function rotateRight<K, V>(root: Node<K, V>) {
  const child = root.left!
  return branch(
    child.key,
    child.value,
    child.left,
    branch(root.key, root.value, child.right, root.right),
  )
}
function balance<K, V>(node: Node<K, V>) {
  const diff = height(node.left) - height(node.right)
  if (diff > 1) {
    const l = node.left!
    if (height(l.right) > height(l.left)) node.left = rotateLeft(l)
    return rotateRight(node)
  }
  if (diff < -1) {
    const r = node.right!
    if (height(r.left) > height(r.right)) node.right = rotateRight(r)
    return rotateLeft(node)
  }
  return node
}
function first<K, V>(node: Node<K, V>) {
  while (node.left) node = node.left
  return node
}
export function orderedIndex<K, V>(compare: (a: K, b: K) => number) {
  function get(node: Tree<K, V>, key: K): V | undefined {
    while (node) {
      const d = compare(key, node.key)
      if (!d) return node.value
      node = d < 0 ? node.left : node.right
    }
  }
  function put(node: Tree<K, V>, key: K, value?: V): Tree<K, V> {
    if (!node) return value === undefined ? undefined : branch(key, value)
    const d = compare(key, node.key)
    if (!d) {
      if (value !== undefined) return branch(key, value, node.left, node.right)
      if (!node.left) return node.right
      if (!node.right) return node.left
      const next = first(node.right)
      return balance(branch(next.key, next.value, node.left, put(node.right, next.key)))
    }
    return balance(
      d < 0
        ? branch(node.key, node.value, put(node.left, key, value), node.right)
        : branch(node.key, node.value, node.left, put(node.right, key, value)),
    )
  }
  function values(node: Tree<K, V>, limit = Infinity) {
    const out: V[] = []
    function visit(n: Tree<K, V>) {
      if (!n || out.length >= limit) return
      visit(n.left)
      if (out.length < limit) out.push(n.value)
      visit(n.right)
    }
    visit(node)
    return out
  }
  function last(node: Node<K, V>) {
    while (node.right) node = node.right
    return node
  }
  return { get, put, values, first, last }
}
export type Index<K, V> = Tree<K, V>
