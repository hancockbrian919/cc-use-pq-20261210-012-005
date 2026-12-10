import { activeFacilities, chainAt, chainOf, clocks, issues } from './network.js';

export function restrictions(state, id, version = Infinity) {
  const ids = new Set([id, ...(version === Infinity ? chainOf(state, id) : chainAt(state, id, version))]);
  return Object.values(state.cases)
    .filter(work => ids.has(work.reach) && work.phase !== 'closed' && issues[work.issue].interrupts)
    .map(work => ({ id: work.id, reach: work.reach, phase: work.phase }));
}

export function keyFor(reach, level) {
  return level + ':' + reach;
}

export function cadence(state, reach, level, day) {
  const record = state.observations[keyFor(reach.id, level)];
  const span = clocks[level].interval;
  const period = Math.floor(day / span);
  const inPeriod = record && Math.floor(record.day / span) === period;
  if (!inPeriod) return { state: 'due', period, since: period * span, current: null };
  if (record.finding === 'restricted') {
    return { state: 'restricted', period, since: period * span, current: record };
  }
  return { state: record.finding === 'clear' ? 'clear' : 'flagged', period, since: period * span, current: record };
}

/* 默认按现行设施；传 version 时按该证据版本仍在用的设施回看。 */
export function overview(state, village, level, day, version = Infinity) {
  const rows = activeFacilities(state, version).filter(reach => !village || reach.village === village)
    .map(reach => ({ ...reach, ...cadence(state, reach, level, day),
      blockers: restrictions(state, reach.id) }));
  return rows;
}

export function breakdown(rows) {
  return rows.reduce((totals, row) => {
    totals[row.state]++;
    if (row.blockers.length) totals.interrupted++;
    return totals;
  }, { due: 0, restricted: 0, flagged: 0, clear: 0, interrupted: 0 });
}
