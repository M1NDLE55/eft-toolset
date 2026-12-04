/*
 * Browser translation and some extensions rewrite the page behind React. Chrome's translate swaps
 * each text node for <font> elements, so a text node React rendered is no longer in the page. When
 * React later removes that node, or inserts something before it (an icon that switches next to a
 * label, a word that appears in a sentence), the DOM throws NotFoundError in React's commit and the
 * page falls to its error screen.
 *
 * These guards make those two calls do the nearest sensible thing instead of throwing, and only when
 * the node isn't where React expects it; every other call goes straight through:
 * - removeChild of a node that was moved inside the parent (wrapped in <font>) removes it from where
 *   it is; one that is already gone is left alone.
 * - insertBefore a node that was moved inside the parent inserts before the parent's child that now
 *   holds it; before a node that has left the parent, it appends. A translated page can then show a
 *   swapped icon on the other side of its label, which beats losing the page or the icon.
 *
 * They only run in the browser and are installed once, before the app hydrates (router.tsx).
 */

const guarded = new WeakSet<Node>();

/** The child of `parent` that contains `node`, or null when `node` isn't inside `parent`. */
function childHolding(parent: Node, node: Node): Node | null {
  let current: Node | null = node;
  while (current && current.parentNode !== parent) current = current.parentNode;
  return current;
}

export function guardTranslatedDom(proto: Node = Node.prototype) {
  if (guarded.has(proto)) return;
  guarded.add(proto);

  const removeChild = proto.removeChild;
  const insertBefore = proto.insertBefore;

  proto.removeChild = function guardedRemoveChild<T extends Node>(this: Node, child: T): T {
    if (child.parentNode === this) return removeChild.call(this, child) as T;
    console.warn("removeChild: the node was moved by something outside the page (a translation or extension)");
    const parent = child.parentNode;
    if (parent && childHolding(this, parent)) removeChild.call(parent, child);
    return child;
  };

  proto.insertBefore = function guardedInsertBefore<T extends Node>(this: Node, node: T, reference: Node | null): T {
    if (reference === null || reference.parentNode === this) return insertBefore.call(this, node, reference) as T;
    console.warn("insertBefore: the reference node was moved by something outside the page (a translation or extension)");
    return insertBefore.call(this, node, childHolding(this, reference)) as T;
  };
}
