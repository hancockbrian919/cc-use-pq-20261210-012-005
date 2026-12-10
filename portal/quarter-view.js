import { action, choose, entry, field, formAction, grid, node, notice, panel, quantity } from './widgets.js';

const labels = { confirmed:'核实相符', mismatch:'发现差异', pending:'证据待补' };
const originalLabels = { confirmed:'原址可核', mismatch:'原址有异', pending:'原址待补' };
const legs = { original:'原址复查', successor:'接替补抽' };

function rowsFor(book) {
  return book.review.replaced ?? [];
}

/* 每个席位的两条结论分开登记：先原址，再按冻结的接替关系补抽。 */
function formFor(book, data, commit) {
  const pending = [...book.review.replaced.filter(row => !row.grade),
    ...book.sample.filter(spot => !book.review.results.some(row => row.seat === spot.reach)
      && !book.review.replaced.some(row => row.seat === spot.reach))];
  const waiting = book.review.replaced.filter(row => row.grade && !row.successorGrade);
  const seatOptions = (list) => choose('reach', list.map(row => {
    const spot = row.reach ? row : book.sample.find(item => item.reach === row.seat);
    return [spot.reach, spot.name + (spot.successor ? ' → ' + spot.successor.name : '')];
  }));
  const stage = pending.length ? 'original' : waiting.length ? 'successor' : 'end';
  const go = action(stage === 'end' ? '结案' : stage === 'original' ? '登记原址复查' : '登记接替补抽','submit');
  const grades = stage === 'successor' ? labels : originalLabels;
  const form = node('form',{},
    stage === 'original' ? [
      field('待核席位',seatOptions(pending)),
      field('原址结论',choose('grade',Object.entries(grades))),
      field('现场水位',quantity('reading',20,0,300)),
    ] : stage === 'successor' ? [
      field('待补抽席位',seatOptions(waiting)),
      field('补抽结论',choose('grade',Object.entries(labels))),
      field('现场水位',quantity('reading',20,0,300)),
    ] : null,
    field('核查依据',entry('evidence','',{maxlength:120})),
    field('核查说明',entry('note','',{maxlength:120})),go);
  formAction(form,go,fields => commit({ ...fields,
    ...(stage === 'end' ? {} : { reading:Number(fields.reading), leg:stage }),
    actor:'C1', action:stage === 'end' ? 'end' : 'check', day:data.day,
    revision:data.revision, book:book.id }));
  return form;
}

function coverageTable(book) {
  const { results, successor, totals } = book.review;
  if (!results?.length) return null;
  return grid('本轮结果与覆盖席位',['环节','席位','设施','结论','责任主体','现场读数','对应观察'],
    results.map(row => [legs[row.leg], row.seat, row.name,
      (row.leg === 'successor' ? labels : originalLabels)[row.grade],
      row.responsibility.holder ?? '—', row.reading, row.reference ?? '—']));
}
function replacementTable(book) {
  const rows = rowsFor(book);
  if (!rows.length) return null;
  return grid('原席位与接替设施',['原席位','接替设施','接替日','原址结论','补抽结论','原址待解释'],
    rows.map(row => [row.name + ' · ' + row.seat,
      row.successor ? row.successor.name + ' · ' + row.successor.reach : '—',
      row.successor?.day ?? '—', row.grade ? originalLabels[row.grade] : '待登记',
      row.successorGrade ? labels[row.successorGrade] : '待补抽',
      row.outstanding.length ? row.outstanding.map(item => item.id).join('、')
        : row.frozen.length ? row.frozen.map(item => item.id + '（冻结时在办）').join('、') : '无']));
}
export function quarterPanel(book,data,submit) {
  const { review } = book;
  const errors = node('div',{ 'aria-live':'polite' });
  async function commit(body) {
    try { await submit(body); }
    catch (error) { errors.replaceChildren(notice(error.message,true)); }
  }
  const table = review.checked.length ? grid('席位核查结果',['设施编号','原址结论','现场读数','对应观察','现场依据'],
    review.checked.filter(row => row.grade).map(row => [row.reach,originalLabels[row.grade],row.reading,
      row.reference,row.evidence])) : null;
  return panel(node('h2',{},'抽查复核'),
    node('p',{},'原址 相符 ' + review.totals.confirmed + ' · 差异 ' + review.totals.mismatch
      + ' · 待补 ' + review.totals.pending + ' · 尚未复查 ' + review.totals.unvisited),
    review.replaced?.length ? node('p',{},'补抽 相符 ' + review.successor.confirmed
      + ' · 差异 ' + review.successor.mismatch + ' · 待补 ' + review.successor.pending
      + ' · 尚未补抽 ' + review.successor.unvisited) : null,
    replacementTable(book),table,coverageTable(book),
    review.unexplained?.length ? notice('原址仍有未解释情况，补抽通过不代替结案：'
      + review.unexplained.map(row => row.seat + '（接替 ' + (row.successor?.name ?? '—')
        + ' 已' + (labels[row.successorGrade] ?? '登记') + '，原址 '
        + (originalLabels[row.original] ?? '未登记')
        + '；' + (row.outstanding.length ? row.outstanding.map(item => item.id).join('、') + ' 在办）'
          : '无在办案卷但仍需说明）')).join('；'),true) : null,
    review.openSeats?.length ? notice('冻结时以下席位原址仍有在办案卷，不能随本册记为通过：'
      + review.openSeats.map(row => row.seat + '（' + row.outstanding
        .map(item => item.id).join('、') + '）').join('；'),true) : null,
    review.closed ? notice('第 ' + review.closed.day + ' 日结案 · ' + review.closed.outcome
      + (review.closed.unresolved?.length ? ' · 结案时仍留 ' + review.closed.unresolved
        .map(row => row.seat).join('、') + ' 待原址澄清' : ''))
      : formFor(book,data,commit),errors);
}
