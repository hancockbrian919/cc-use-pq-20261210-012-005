import { activeFacilities, chain, clocks, facilityIndex, facilityOf, facilitiesOf, holders, issues, responsibility, verdicts } from '../inspection/network.js';
import { agenda } from '../inspection/agenda.js';
import { quarter, seatRows, successorMap } from '../inspection/quarter.js';
import { breakdown, overview, restrictions } from '../inspection/status.js';
import { count, member, need } from './rules.js';

function caseCard(state, work, day) {
  const spot = facilityOf(state, work.reach);
  return { ...work, name: spot?.name ?? work.reach, village: spot?.village ?? null,
    issueLabel: issues[work.issue].label, checklist: issues[work.issue].needs, status: verdicts[work.phase],
    late: work.phase !== 'closed' && work.deadline !== null && day > work.deadline,
    retired: Object.hasOwn(state.retired, work.reach) };
}

export function patrol(state, actor, day = state.day) {
  const { village, name } = member(holders, actor, '巡查人');
  need(village, 'scope', '请选择村级巡查人', 403);
  count(day, '查看日期', state.day, 730);
  const rows = overview(state, village, 'daily', day);
  const needsWork = Object.values(state.cases).filter(work =>
    facilityOf(state, work.reach)?.village === village && work.phase !== 'closed');
  return {
    revision: state.revision, day, village, name, actor, level: clocks.daily.name,
    rows: rows.map(row => ({ reach: row.id, name: row.name, kind: row.kind, state: row.state,
      current: row.current && { day: row.current.day, finding: row.current.finding, reading: row.current.reading },
      blockers: row.blockers.map(b => facilityOf(state, b.reach)?.name ?? b.reach) })),
    totals: breakdown(rows), agenda:agenda(state,actor,day),
    work: needsWork.map(work => ({ id: work.id, phase: work.phase, label: verdicts[work.phase],
      name: facilityOf(state, work.reach)?.name ?? work.reach, scope: work.caretaker === actor,
      retired: Object.hasOwn(state.retired, work.reach), checklist: issues[work.issue].needs })),
  };
}

export function town(state, day = state.day) {
  count(day, '查看日期', state.day, 730);
  const coverage = overview(state, null, 'monthly', day);
  const cases = Object.values(state.cases).map(work => caseCard(state, work, day));
  return {
    revision: state.revision, day, coverage, totals: breakdown(coverage), cases,
    roster: Object.entries(holders).filter(([,user]) => user.village)
      .map(([id, user]) => ({ id, ...user })),
  };
}

export function caseDetails(state, id) {
  const item = caseCard(state, member(state.cases, id, '案卷'), state.day);
  const live = restrictions(state, item.reach).filter(b => b.id !== id);
  const affected = overview(state, null, 'daily', state.day).filter(row =>
    row.id === item.reach || (issues[item.issue].interrupts
      && chainOfIds(state, row.id).includes(item.reach)));
  /* 案卷原据仍绑定原设施；接替关系单列，避免把新设施的记录混入原址。 */
  const step = state.replacements[item.reach];
  const replacement = step ? { ...step, successor: facilityOf(state, step.to)?.name ?? step.to,
    responsibility: responsibility(state, step.to) } : null;
  return { revision: state.revision, day: state.day, item, live, affected, replacement,
    events: state.events.filter(e => e.case === id) };
}
function chainOfIds(state, id) {
  const index = facilityIndex(state);
  const parents = [];
  let step = index[id];
  while (step?.upstream && index[step.upstream]) {
    step = index[step.upstream];
    parents.push(step.id);
  }
  return parents;
}

export function manifest(state, id, detailed = false) {
  const book = member(state.samples, id, '抽查册');
  const review = quarter(state,book);
  if (!detailed) return { ...book, review };
  const successors = successorMap(state, book);
  const seats = Object.fromEntries(seatRows(state, book).map(row => [row.seat, row]));
  const details = book.sample.map(spot => {
    const observation = spot.observed && state.events.find(event => event.seq === spot.observed);
    const blocked = spot.basis.map(id => state.events.find(event => event.case === id && event.action === 'observe'));
    const successor = successors[spot.reach];
    const seat = seats[spot.reach];
    /* 冻结详情只放冻结时点的事实；现行待办由 review.replaced 另列。 */
    return { ...spot, observation, blocked, frozen:seat?.frozen ?? [],
      successor: successor ? { ...successor, responsibility:responsibility(state, successor.reach) } : null,
      responsibility:responsibility(state, spot.reach) };
  });
  return { ...book, details, review };
}

/* 现行设施清单：供抽查岗登记退役与接替时选择。 */
export function facilities(state) {
  return activeFacilities(state).map(row => ({ id:row.id, name:row.name, village:row.village,
    kind:row.kind, upstream:row.upstream, high:row.high }));
}

export function catalogs(state) {
  return Object.values(state.samples).reverse().map(({ id, day, depth, revision, checksum, sample, population }) =>
    ({ id, day, depth, revision, checksum, count: sample.length, population: population.length }));
}

export function events(state, options) {
  const version = count(options.version ?? state.revision, '证据版本', 0, state.revision);
  const cursor = count(options.after ?? 0, '起始记录', 0, version);
  const take = count(options.take ?? 16, '每页条数', 1, 60);
  const reach = options.reach ? facilityOf(state, options.reach) : null;
  need(!options.reach || reach, 'missing', '找不到设施', 404);
  const id = reach ? reach.id : null;
  const records = state.events.filter(row => row.seq > cursor && row.seq <= version && (!id || row.reach === id));
  const page = records.slice(0, take);
  return { version, reach: id, page, next: records.length > take ? page.at(-1).seq : null };
}

function cell(value) {
  const text = String(value ?? '');
  const safe = typeof value === 'string' && /^\s*[=+@-]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"','""') + '"';
}

export function download(state, id) {
  const book = manifest(state, id, true);
  const rows = [
    ['册号',book.id,'冻结版本',book.revision,'母体',book.population.join(' '),'摘要',book.checksum],
    ['设施','村','抽查原因','月排状态','原观察版本','受限案卷','现场依据'],
    ...book.details.map(spot => [spot.name,spot.village,spot.reason,spot.coverage,spot.observed,
      spot.basis.join(' '),spot.observation?.evidence ?? '']),
  ];
  return '\ufeff' + rows.map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

export function fieldHistory(state,options) {
  const actor = options.actor;
  const { village } = member(holders,actor,'巡查岗');
  const reach = facilityOf(state, options.reach);
  need(reach,'missing','找不到设施',404);
  need(village === reach.village,'scope','仅能读取本岗设施原据',403);
  const version = count(options.version ?? state.revision,'证据版本',0,state.revision);
  const page = state.events.filter(row => row.seq <= version && row.actor === actor
    && row.reach === reach.id && row.action === 'observe').slice(-8).reverse();
  /* 记录跟着刚选中的设施走；责任主体按该设施所在村解析。 */
  return { version, reach:reach.id, name:reach.name, village:reach.village,
    holder:responsibility(state, reach.id).holder, page };
}
