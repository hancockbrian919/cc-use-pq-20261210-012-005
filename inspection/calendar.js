import { holders, facilitiesOf, clocks } from './network.js';
import { count,member,need } from '../repair/rules.js';

const DAY_COUNT = 30;
const MAX_DAY = 730;

function completion(records, cells) {
  const scheduled = cells.filter(row => row.scheduled);
  const observed = scheduled.filter(row => row.result !== 'due');
  return {
    expected:scheduled.length, visited:observed.length, late:scheduled.length-observed.length,
    restricted:observed.filter(row => row.result === 'restricted').length,
    flagged:observed.filter(row => row.result === 'flagged').length, reports:records.length,
  };
}
function chooseLatest(observations, reach) {
  const selected = new Map();
  for (const note of observations) {
    if (note.reach === reach.id) selected.set(note.day,note);
  }
  return selected;
}
/* 设施只在自身起用至退役之间计入应巡；替换登记前后来看都不改写对侧日子。 */
function cell(day, currentDay, event, born, gone) {
  const result = event ? event.outcome === 'clear' ? 'clear'
    : event.outcome === 'restricted' ? 'restricted' : 'flagged' : 'due';
  const scheduled = day <= currentDay && (born == null || day >= born) && (gone == null || day <= gone);
  /* 未到期的格子不带观察字段，避免整月日历按天重复空值。 */
  if (!event) return { day, elapsed:scheduled, scheduled, result };
  return { day, elapsed:scheduled, scheduled, result, version:event.seq,
    water:event.measure ?? null, case:event.case ?? null };
}
function summarizeMonth(rows) {
  return rows.reduce((summary,row) => {
    for (const field of Object.keys(summary)) summary[field] += row.totals[field];
    return summary;
  }, { expected:0,visited:0,late:0,restricted:0,flagged:0,reports:0 });
}

export function calendar(state, options) {
  const who = member(holders,options.actor,'村级岗位');
  need(who.village,'scope','需要村级岗位选择巡查月',403);
  const version = count(options.version ?? state.revision,'证据版本',0,state.revision);
  const through = version === 0 ? 0 : state.events.find(row => row.seq === version).day;
  const month = count(options.month ?? Math.floor(through/DAY_COUNT),'巡查月',0,Math.floor(MAX_DAY/DAY_COUNT));
  const from = month*DAY_COUNT;
  const until = Math.min(MAX_DAY,from+DAY_COUNT-1);
  const days = Array.from({ length:until-from+1 },(_,i) => i+from);
  const history = state.events.filter(row => row.seq <= version && row.action === 'observe'
    && row.level === 'daily' && row.actor === options.actor && row.day >= from && row.day <= until);
  const birth = row => row.sinceDay ?? (row.since ? state.events.find(e => e.seq === row.since)?.day : null);
  /* 当月只要有一天在用就留在日历里：换闸不清掉本岗已登记的旧日原据。 */
  const rows = facilitiesOf(state).filter(row => row.village === who.village)
    .filter(row => {
      const gone = state.retired[row.id];
      /* 只看当月：换闸前登记的日子仍是本岗原据，接替后逐日另计。 */
      const born = birth(row);
      if (born != null && born > until) return false;
      if (gone && gone.day < from) return false;
      return true;
    }).map(reach => {
    const observed = chooseLatest(history,reach);
    const gone = state.retired[reach.id];
    const cells = days.map(day => cell(day,through,observed.get(day),birth(reach),gone?.day ?? null));
    return { reach:reach.id,name:reach.name,cells,
      totals:completion(history.filter(row => row.reach === reach.id),cells) };
  });
  return { village:who.village,actor:options.actor,view:clocks.daily.name,
    version,month,from,until,through,days,rows,totals:summarizeMonth(rows) };
}

export function dayDetails(state, options) {
  const period = calendar(state,options);
  const row = period.rows.find(spot => spot.reach === options.reach);
  need(row,'scope','仅能查看本村设施',403);
  const date = count(options.day,'现场日',period.from,period.until);
  const slot = row.cells.find(cell => cell.day === date);
  const record = state.events.find(event => event.seq === slot.version);
  return { version:period.version,month:period.month,village:period.village,reach:row.reach,name:row.name,
    day:date,status:slot.result,elapsed:slot.elapsed,
    evidence:record ? { note:record.note,evidence:record.evidence,reading:record.measure,
      seq:record.seq,case:record.case,actor:record.actor } : null };
}
