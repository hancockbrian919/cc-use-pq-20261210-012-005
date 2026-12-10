import { createHash } from 'node:crypto';
import { clocks, facilityIndex, facilityOf, facilitiesOf, holders, issues, journalLabels } from '../inspection/network.js';
import { keyFor, restrictions } from '../inspection/status.js';
import { closeBook, decision } from '../inspection/quarter.js';
import { draw } from '../inspection/audit.js';
import { count, member, memo, need, requireVersion } from './rules.js';

export function blank() {
  return { revision: 0, day: 0, nextCase: 1, nextSample: 1, nextFacility: 1,
    observations: {}, cases: {}, samples: {}, inspections: {}, events: [],
    facilities: {}, upstream: {}, retired: {}, replacements: {} };
}
function active(state, id, description = '设施') {
  return member(facilityIndex(state), id, description);
}
/* 已退役设施仍能定位；调用方据此给出退役原因，而不是笼统的找不到。 */
function known(state, id, description = '设施') {
  const row = facilitiesOf(state).find(item => item.id === id);
  need(row, 'missing', '找不到' + description, 404);
  return row;
}
const kinds = { 闸门:'闸门', 斗渠:'斗渠', 引水口:'引水口' };
function authorization(actor, expected) {
  need(actor === expected, 'scope', '该岗位不能办理此动作', 403);
}
function phase(work, expected) {
  need(work.phase === expected, 'phase', '案卷状态已改变，请回读', 409, { phase: work.phase });
}
function evidence(raw) {
  return memo(raw.evidence, '现场依据');
}

function observe(state, raw) {
  const reach = active(state, raw.reach);
  const who = holders[raw.actor];
  member(clocks, raw.level, '巡查周期');
  if (raw.level === 'daily') {
    need(who.village === reach.village, 'scope', '仅可巡查本村设施', 403);
  } else authorization(raw.actor, 'T1');
  const pressure = count(raw.reading, '水位（厘米）', 0, 300);
  const found = raw.finding;
  const entry = { reach: reach.id, level: raw.level, actor: raw.actor, day: raw.day,
    seq: state.revision + 1, evidence: evidence(raw), reading: pressure, finding: found, case: null };
  const scope = keyFor(reach.id, raw.level);
  const prior = state.observations[scope];
  const block = restrictions(state, reach.id);
  need(!prior || prior.day <= raw.day, 'date', '不能覆盖较新的现场观察', 409);
  if (found === 'clear') {
    need(block.length === 0 && pressure >= 10, 'water', '设施供水受限，不能登记正常', 409, { blockers: block });
  } else if (found === 'restricted') {
    need(block.length > 0, 'cause', '没有影响当前设施的在办故障', 409);
  } else {
    member(issues, found, '现象');
    const open = Object.values(state.cases).find(work => work.reach === reach.id && work.phase !== 'closed');
    if (open) {
      need(open.issue === found, 'case', '同处已有在办的另一现象，请先核实', 409, { id: open.id });
      entry.case = open.id;
    } else {
      const id = 'C' + String(state.nextCase++).padStart(4,'0');
      state.cases[id] = {
        id, reach: reach.id, issue: found, phase: 'new', opened: raw.day,
        openedBy: raw.actor, firstEvidence: entry.evidence, caretaker: null, deadline: null,
        attempts: [], verified: null,
      };
      entry.case = id;
    }
  }
  state.observations[scope] = entry;
  return { reach: reach.id, level:raw.level, case: entry.case, measure: pressure, evidence: entry.evidence, outcome: found };
}

/* 退役设施只保留历史；不得再按现行设施派工或实修，原址情况走 settle 澄清。 */
function openCase(state, raw, allowRetired = false) {
  const work = member(state.cases, raw.id, '案卷');
  if (!allowRetired) {
    need(!Object.hasOwn(state.retired, work.reach), 'retired',
      '原设施已退役，请先登记原址处理', 409, { reach:work.reach });
  }
  return work;
}

function assign(state, raw) {
  authorization(raw.actor, 'T1');
  const work = openCase(state, raw);
  phase(work, 'new');
  const keeper = member(holders, raw.person, '维修岗');
  need(keeper.village === member(facilityIndex(state), work.reach, '设施').village,
    'scope', '请选择本村维修岗', 403);
  work.caretaker = raw.person;
  work.deadline = count(raw.deadline, '计划完修日', raw.day, raw.day + 30);
  work.phase = 'assigned';
  return { case: work.id, reach: work.reach, deadline: work.deadline, owner: work.caretaker };
}

function repair(state, raw) {
  const work = openCase(state, raw);
  phase(work, 'assigned');
  authorization(raw.actor, work.caretaker);
  const attempt = { day: raw.day, actor: raw.actor, evidence: evidence(raw),
    reading: count(raw.reading, '实修读数', 0, 300), inspect: null };
  work.attempts.push(attempt);
  work.phase = 'test';
  return { case: work.id, reach: work.reach, attempt: work.attempts.length, evidence: attempt.evidence };
}

function verify(state, raw) {
  authorization(raw.actor, 'T1');
  const work = openCase(state, raw);
  phase(work, 'test');
  const attempt = work.attempts.at(-1);
  const reading = count(raw.reading, '复验水位', 0, 300);
  const obstruction = restrictions(state, work.reach).filter(row => row.id !== work.id);
  if (raw.pass === true) {
    need(reading >= 10, 'water', '复验水位不足，不能恢复', 409);
    need(!obstruction.length, 'upstream', '上游仍有受限案卷', 409, { blockers: obstruction });
  } else need(raw.pass === false, 'result', '应选择是否通过复验');
  attempt.inspect = { actor: raw.actor, day: raw.day, reading, evidence: evidence(raw), pass: raw.pass };
  work.phase = raw.pass ? 'closed' : 'assigned';
  if (raw.pass) work.verified = raw.day;
  return { case: work.id, reach: work.reach, phase: work.phase, evidence: attempt.inspect.evidence, reading };
}

/* 原址另有未解释情况时，由镇岗逐案登记澄清；不会因新设施通过而复用原结论。 */
function settle(state, raw) {
  authorization(raw.actor, 'T1');
  const work = openCase(state, raw, true);
  need(work.phase !== 'closed', 'phase', '该案卷已结案', 409);
  const previous = work.phase;
  work.phase = 'closed';
  /* 澄清不等于复验通过：verified 保持 null，便于区分恢复与单独说明。 */
  work.settled = { day:raw.day, actor:raw.actor, evidence:evidence(raw), seq:state.revision + 1,
    previous };
  return { case:work.id, reach:work.reach, settled:work.settled };
}

function sample(state, raw) {
  authorization(raw.actor, 'C1');
  const manifest = draw(state, raw);
  /* 冻结席位登记当时的接替关系，后续替换不改旧册。 */
  manifest.sample = manifest.sample.map(spot => {
    const step = state.replacements[spot.reach];
    const next = step ? facilityOf(state, step.to) : null;
    return next ? { ...spot, successor: { reach: next.id, name: next.name, village: next.village,
      day: step.day, seq: step.seq, reason: step.reason } } : spot;
  });
  const checksum = createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
  manifest.checksum = checksum;
  state.samples[manifest.id] = manifest;
  state.nextSample++;
  return { sample: manifest.id, checksum, spots: manifest.sample.length };
}

/* 市级岗登记退役与接替关系：新设施继承原位置的上游并把原下游改接到自己名下。 */
function replace(state, raw) {
  authorization(raw.actor, 'C1');
  const from = known(state, raw.from, '原设施');
  need(!state.retired[from.id], 'retired', '该设施已退役，不能重复接替', 409, { reach:from.id });
  const name = memo(raw.name, '接替设施名称', 40);
  const kind = member(kinds, raw.kind ?? from.kind, '设施类型');
  const parent = raw.upstream ?? from.upstream;
  if (parent !== null) {
    const above = member(facilityIndex(state), parent, '上游设施');
    need(!state.retired[above.id], 'retired', '上游设施已退役', 409);
    let step = above;
    const seen = new Set();
    while (step && !seen.has(step.id)) {
      need(step.id !== from.id, 'cycle', '接替设施不能挂在原设施下游', 409);
      seen.add(step.id);
      step = step.upstream ? facilityIndex(state)[step.upstream] : null;
    }
  }
  const seq = state.revision + 1;
  const id = 'R' + String(state.nextFacility++).padStart(2, '0');
  state.facilities[id] = { id, name, village: from.village, kind, upstream: parent,
    high: raw.high === true, since: seq, sinceDay: raw.day };
  const moved = facilitiesOf(state)
    .filter(row => row.id !== id && row.upstream === from.id && !state.retired[row.id])
    .map(row => row.id);
  for (const child of moved) state.upstream[child] = id;
  const legacy = Object.values(state.cases)
    .filter(work => work.reach === from.id && work.phase !== 'closed')
    .map(work => ({ case:work.id, issue:work.issue, phase:work.phase }));
  state.replacements[from.id] = { from: from.id, to: id, day: raw.day, seq,
    reason: memo(raw.evidence, '接替依据') };
  state.retired[from.id] = { day: raw.day, seq, to: id };
  return { from: from.id, to: id, name, kind, parent, moved, legacy };
}

const commands = { observe, assign, repair, verify, sample, replace, settle,
  check:decision, end:closeBook };

export function apply(input, raw) {
  requireVersion(raw, input);
  member(holders, raw.actor, '办理岗位');
  const day = count(raw.day, '现场日', input.day, 730);
  const command = member(commands, raw.action, '工作动作');
  const note = memo(raw.note, '办理说明');
  const state = structuredClone(input);
  const result = command(state, raw);
  state.day = day;
  state.revision++;
  state.events.push({ seq: state.revision, actor: raw.actor, day, action: raw.action,
    label: journalLabels[raw.action], note, ...result });
  return { state, receipt: { revision: state.revision, action: raw.action, ...result } };
}
