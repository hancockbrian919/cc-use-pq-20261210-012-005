import { count, member, memo, need } from '../repair/rules.js';
import { facilityOf, responsibility } from './network.js';

export const grades = { confirmed:'补抽相符', mismatch:'补抽差异', pending:'补抽待补' };
export const originalGrades = { confirmed:'原址可核', mismatch:'原址有异', pending:'原址待补' };
export const legs = { original:'原址复查', successor:'接替补抽' };

function openBook(state, raw) {
  need(raw.actor === 'C1','scope','市级抽查岗负责登记核查和结案',403);
  const book = member(state.samples,raw.book,'抽查册');
  need(!book.closed,'locked','本册已结案',409);
  return book;
}

function seatOf(book, reach) {
  const spot = book.sample.find(row => row.reach === reach);
  need(spot,'seat','只能核查本册选中的席位',404);
  return spot;
}

/* 接替关系按读取时点解析：抽查冻结后才登记的替换也要进入本册待办。
   已结案的册只认结案前登记的替换，后续变动不改旧结论。 */
export function successorOf(state, reach, cutoff = Infinity) {
  const step = state.replacements?.[reach];
  if (!step || step.seq > cutoff) return null;
  const row = facilityOf(state, step.to);
  if (!row) return null;
  return { reach:row.id, name:row.name, village:row.village,
    day:step.day, seq:step.seq, reason:step.reason };
}

export function successorMap(state, book) {
  const cutoff = book.closed?.seq ?? state.revision;
  return Object.fromEntries(book.sample
    .map(spot => [spot.reach, successorOf(state, spot.reach, cutoff)])
    .filter(([, row]) => row));
}

export function openCases(state, reach) {
  return Object.values(state.cases ?? {}).filter(work => work.reach === reach && work.phase !== 'closed')
    .map(work => ({ id:work.id, issue:work.issue, phase:work.phase }));
}

/* 冻结时的原址在办情况按截止版本回放，后续结案不回到旧册。 */
export function replayOpen(state, reach, version) {
  const work = new Map();
  for (const event of state.events) {
    if (event.seq > version) break;
    if (event.reach !== reach) continue;
    if (event.action === 'observe' && event.case) {
      if (!work.has(event.case)) work.set(event.case, { id:event.case, issue:event.outcome,
        phase:'new', opened:event.day });
    } else if (event.case && work.has(event.case)) {
      const row = work.get(event.case);
      if (event.action === 'assign') row.phase = 'assigned';
      if (event.action === 'repair') row.phase = 'test';
      if (event.action === 'verify') row.phase = event.phase;
    }
  }
  return [...work.values()].filter(row => row.phase !== 'closed');
}

/* 每条席位有两条彼此独立的结论：原址复查与接替设施补抽。
   补抽通过只说明新设施当下可用，不替原址尚未解释的情况结案。 */
export function decision(state, raw) {
  const book = openBook(state, raw);
  const spot = seatOf(book, raw.reach);
  const leg = raw.leg ?? 'original';
  member(legs, leg, '核查环节');
  const records = state.inspections[book.id] ??= {};
  const record = records[spot.reach] ??= { book:book.id, reach:spot.reach, reference:spot.observed,
    successor:null, grade:null, reading:null, evidence:null,
    successorGrade:null, successorReading:null, successorEvidence:null };
  /* 结案前始终按现行接替解析；结案后记录固定当时关系。 */
  record.successor ??= successorOf(state, spot.reach,
    book.closed?.seq ?? state.revision);
  const reading = count(raw.reading, '现场读数', 0, 300);
  const evidence = memo(raw.evidence, '核查依据');
  if (leg === 'original') {
    need(!record.grade, 'seat', '本席位原址复查已登记', 409);
    member(originalGrades, raw.grade, '原址结论');
    if (raw.grade === 'confirmed' && spot.coverage === 'clear') {
      need(reading >= 10, 'water', '现场水位不支持原正常结论', 409);
    }
    Object.assign(record, { grade:raw.grade, reading, evidence, day:raw.day,
      seq:state.revision + 1, leg, stillOpen:openCases(state, spot.reach) });
    return { book:book.id, reach:spot.reach, leg, grade:raw.grade, reading,
      successor:record.successor };
  }
  need(record.successor, 'replacement', '该席位没有登记接替设施，只能按原址复查', 409);
  need(!record.successorGrade, 'seat', '本席位补抽已登记', 409);
  member(grades, raw.grade, '补抽结论');
  if (raw.grade === 'confirmed') need(reading >= 10, 'water', '补抽水位不足，不能登记相符', 409);
  Object.assign(record, { successorGrade:raw.grade, successorReading:reading,
    successorEvidence:evidence, successorDay:raw.day, successorSeq:state.revision + 1, successorLeg:leg });
  /* 新设施通过只记录在补抽腿，原址结论与未解释案卷都保持原样。 */
  return { book:book.id, reach:spot.reach, leg, grade:raw.grade, reading,
    successor:record.successor };
}

/* 每个席位的冻结依据与现行情况并列：冻结的母体不动，接替和未办项按现行解析。 */
export function seatRows(state, book) {
  const records = state.inspections[book.id] ?? {};
  const successors = successorMap(state, book);
  return book.sample.map(spot => {
    const record = records[spot.reach] ?? {};
    const successor = successors[spot.reach] ?? null;
    return { seat:spot.reach, name:spot.name, village:spot.village,
      reference:spot.observed, frozen:replayOpen(state, spot.reach, book.inspectedThrough),
      grade:record.grade ?? null, reading:record.reading ?? null,
      evidence:record.evidence ?? null, day:record.day ?? null,
      responsibility:responsibility(state, spot.reach),
      successor, successorGrade:record.successorGrade ?? null,
      successorReading:record.successorReading ?? null, successorEvidence:record.successorEvidence ?? null,
      successorDay:record.successorDay ?? null, successorOpen:successor ? openCases(state, successor.reach) : [],
      outstanding:openCases(state, spot.reach) };
  });
}

export function closeBook(state, raw) {
  const book = openBook(state, raw);
  const seats = seatRows(state, book);
  const unfinished = [];
  for (const row of seats) {
    if (!row.grade) unfinished.push({ reach:row.seat, leg:'original' });
    if (row.successor && !row.successorGrade) unfinished.push({ reach:row.seat, leg:'successor' });
  }
  need(!unfinished.length, 'coverage', '应先为每个席位登记原址复查；有接替设施的还需补抽', 409, { unfinished });
  const unresolved = seats.filter(row => row.outstanding.length
    || (row.grade !== null && row.grade !== 'confirmed'));
  book.closed = { day:raw.day, seq:state.revision+1, outcome:memo(raw.evidence,'结案依据'),
    unresolved:unresolved.map(row => ({ seat:row.seat, grade:row.grade,
      outstanding:row.outstanding })) };
  return { book:book.id, closed:book.closed, snapshot:book.checksum };
}

export function quarter(state, book) {
  const seats = seatRows(state, book);
  const totals = { confirmed:0, pending:0, mismatch:0, unvisited:0 };
  const successor = { confirmed:0, pending:0, mismatch:0, unvisited:0 };
  for (const row of seats) {
    if (row.grade) totals[row.grade]++;
    if (row.successorGrade) successor[row.successorGrade]++;
  }
  const replaced = seats.filter(row => row.successor);
  totals.unvisited = seats.length - seats.filter(row => row.grade).length;
  successor.unvisited = replaced.length - replaced.filter(row => row.successorGrade).length;
  /* 每条结果标明它覆盖的席位、设施和责任主体。 */
  const results = seats.flatMap(row => {
    const list = [];
    if (row.grade) list.push({ leg:'original', seat:row.seat, reach:row.seat, name:row.name,
      grade:row.grade, reading:row.reading, reference:row.reference, evidence:row.evidence,
      day:row.day, responsibility:row.responsibility });
    if (row.successorGrade) list.push({ leg:'successor', seat:row.seat, reach:row.successor.reach,
      name:row.successor.name, grade:row.successorGrade, reading:row.successorReading,
      reference:null, evidence:row.successorEvidence, day:row.successorDay,
      responsibility:responsibility(state, row.successor.reach) });
    return list;
  });
  /* 新设施补抽相符并不勾销原址：原址结论非相符或仍有未解释案卷时单列。 */
  const unexplained = replaced.filter(row => row.successorGrade
    && (row.grade !== 'confirmed' || row.outstanding.length > 0))
    .map(row => ({ seat:row.seat, name:row.name, original:row.grade,
      successor:row.successor, successorGrade:row.successorGrade,
      outstanding:row.outstanding, frozen:row.frozen }));
  /* 冻结时原址仍在办的席位单列：无论补抽是否通过，都不能当作已解释。
     这里用冻结回放而不是现行案卷，旧册回看不随后续结案改口。 */
  const openSeats = seats.filter(row => row.frozen.length)
    .map(row => ({ seat:row.seat, name:row.name, grade:row.grade,
      successorGrade:row.successorGrade, outstanding:row.frozen }));
  return { totals, successor,
    checked:Object.values(state.inspections[book.id] ?? {}).map(row => ({ ...row,
      gradeLabel:row.grade ? originalGrades[row.grade] : null,
      successorGradeLabel:row.successorGrade ? grades[row.successorGrade] : null })),
    results, replaced, unexplained, openSeats, closed:book.closed ?? null };
}
