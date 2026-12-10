export function responsibilityOf(spot, selected) {
  if (selected === spot.reach) return spot.responsibility?.holder ?? '—';
  return spot.successor?.responsibility?.holder ?? '—';
}
