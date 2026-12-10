import { createHash } from 'node:crypto';
import { overview, restrictions } from './status.js';
import { facilityOf } from './network.js';
import { count, need } from '../repair/rules.js';

function successorOf(state, id) {
  const step = state?.replacements?.[id];
  if (!step) return null;
  const next = facilityOf(state, step.to);
  return next ? { reach:next.id, name:next.name, village:next.village,
    day:step.day, seq:step.seq, reason:step.reason } : null;
}
function openAt(state, id) {
  return Object.values(state.cases)
    .filter(work => work.reach === id && work.phase !== 'closed')
    .map(work => ({ id:work.id, issue:work.issue, phase:work.phase, opened:work.opened }));
}

function order(a, b) {
  return Number(b.blockers.length > 0) - Number(a.blockers.length > 0)
    || Number(b.high) - Number(a.high)
    || a.id.localeCompare(b.id);
}

export function draw(state, input) {
  const day = count(input.day, '抽查日', state.day, 730);
  const depth = count(input.depth, '每村席位', 1, 4);
  const live = overview(state, null, 'monthly', day, state.revision);
  /* 原位置仍在办的情况按原席位补入：换闸不清掉当时选中的依据。 */
  const seat = new Map(live.map(row => [row.id, row]));
  for (const work of Object.values(state.cases)) {
    if (work.phase === 'closed' || seat.has(work.reach)) continue;
    const spot = facilityOf(state, work.reach);
    if (!spot) continue;
    seat.set(spot.id, { ...spot, village:spot.village, high:spot.high,
      state:'restricted', current:null, blockers:restrictions(state, spot.id) });
  }
  const rows = [...seat.values()].toSorted(order);
  const places = [...new Set(rows.map(row => row.village))].sort();
  const sample = places.flatMap(village => rows.filter(row => row.village === village).slice(0, depth)).map(row => ({
    reach: row.id, name: row.name, village: row.village, priority: row.high,
    basis: row.blockers.map(item => item.id), observed: row.current?.seq ?? null,
    coverage: row.state, reason: row.blockers.length ? '供水受限' : row.high ? '重点设施' : '常规轮查',
    successor: successorOf(state, row.id),
    legacy: openAt(state, row.id),
  }));
  const manifest = {
    id: 'S' + String(state.nextSample).padStart(3,'0'), day, depth, revision: state.revision + 1,
    inspectedThrough: state.revision, population: rows.map(row => row.id).sort(), sample,
  };
  const checksum = createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
  need(sample.length > 0, 'empty', '当前没有可抽查设施', 409);
  return { ...manifest, checksum };
}
