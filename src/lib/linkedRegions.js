export function normalizeGroup(value) {
  return String(value || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');
}

export function linkedRegionIds(regions, id) {
  const active = (regions || []).filter(r => !r.deleted && r.view !== '__deleted__');
  const selected = active.find(r => r.id === id);
  if (!selected || selected.locked) return [];
  const group = normalizeGroup(selected.syncGroup);
  if (!group) return [id];
  return active.filter(r => !r.locked && normalizeGroup(r.syncGroup) === group).map(r => r.id);
}

export function changeLinkedColor(regions, choices, id, color) {
  const next = { ...choices };
  for (const target of linkedRegionIds(regions, id)) {
    if (color == null) delete next[target];
    else next[target] = color;
  }
  return next;
}
