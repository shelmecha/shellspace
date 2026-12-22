// The corner radius Herdr's panes use right now, from layout() and layoutOptions().
// Follows edits to the layout and its options. Square corners give 0.
export function herdrRadius(tree, chosen = {}) {
  const sets = Object.entries(tree?.options ?? {}).map(([name, option]) => option?.set?.[String(chosen?.[name] ?? option?.default)]);
  const path = findTabs(tree, []);
  if (!path) return 0;
  const value = (node, key, inPane) => {
    let found = inPane ? node.content?.pane?.[key] : node[key];
    for (const set of sets) {
      const patch = inPane ? set?.[node.id]?.content?.pane : set?.[node.id];
      if (patch && key in patch) found = patch[key];
    }
    return found;
  };
  const radius = (node, inPane) => {
    return Math.max(0, ...[value(node, "corners", inPane)?.radii, value(node, "radius", inPane)].flat().filter(Number.isFinite));
  };
  // The pane itself first, then the nearest rounded container around it.
  const block = path[path.length - 1];
  return radius(block, true) || path.reverse().map((node) => radius(node, false)).find(Boolean) || 0;
}

function findTabs(node, path) {
  if (!node) return null;
  const here = [...path, node];
  if (node.content?.tab !== undefined) return here;
  for (const child of node.children ?? []) {
    const found = findTabs(child, here);
    if (found) return found;
  }
  return null;
}
