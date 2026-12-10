import type { Object3D } from "three";

/**
 * Removes the object from its parent, and returns a function that adds it
 * back to that parent, unless the caller has added it to another parent
 * meanwhile. The object returns before the first of its former following
 * siblings that is in the parent, so the children keep their order when
 * several objects return in any order. With `sortObjects` false, the
 * renderer draws the children in this order.
 */
export function detachFromParent(object: Object3D): () => void {
  const parent = object.parent;
  if (parent === null) return () => {};
  const following = parent.children.slice(parent.children.indexOf(object) + 1);
  parent.remove(object);
  return () => {
    if (object.parent !== null) return;
    parent.add(object);
    const next = following.find((sibling) => sibling.parent === parent);
    if (next === undefined) return;
    const children = parent.children;
    children.splice(children.indexOf(object), 1);
    children.splice(children.indexOf(next), 0, object);
  };
}
