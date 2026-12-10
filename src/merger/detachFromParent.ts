import type { Object3D } from "three";

/**
 * Removes the object from its parent, and returns a function that adds it
 * back to that parent, unless the caller has added it to another parent
 * meanwhile. The object returns before the sibling that followed it, so the
 * children of the parent keep their order when several objects return in any
 * order: the renderer draws objects with equal sort keys in that order.
 */
export function detachFromParent(object: Object3D): () => void {
  const parent = object.parent;
  if (parent === null) return () => {};
  const next = parent.children[parent.children.indexOf(object) + 1] ?? null;
  parent.remove(object);
  return () => {
    if (object.parent !== null) return;
    parent.add(object);
    if (next === null || next.parent !== parent) return;
    const children = parent.children;
    children.splice(children.indexOf(object), 1);
    children.splice(children.indexOf(next), 0, object);
  };
}
