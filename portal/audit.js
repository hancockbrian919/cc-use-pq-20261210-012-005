import { action, choose, entry, field, formAction, grid, jump, node, notice, panel, quantity, coverageLabels } from './widgets.js';
import { quarterPanel } from './quarter-view.js';
import { encode, load, write } from './client.js';

function cover(book) {
  const replaced = book.review.replaced ?? [];
  return panel(node('h2',{},book.id + ' · 第 ' + book.day + ' 日抽查'),
    node('p',{},'母体 ' + book.population.length + ' 处 · 每村 ' + book.depth + ' 席 · 冻结于第 ' + book.revision + ' 版'),
    node('p',{},node('code',{},book.checksum)),
    grid('抽查席位',['村','设施','抽查原因','冻结月排','当时受限'],book.sample.map(row =>
      [row.village,row.name,row.reason,coverageLabels[row.coverage],row.basis.join('、') || '无'])),
    replaced.length ? node('p',{},'本册有 ' + replaced.length + ' 席已登记接替：'
      + replaced.map(row => row.name + ' → ' + (row.successor?.name ?? '—')).join('；')
      + '。原席位的原观察与母体保持冻结，补抽另记。') : null,
    node('div',{class:'actions'},jump('下载原抽查册 CSV','/api/book.csv?' + encode({ id:book.id }))));
}

async function openBook(main, id, signal) {
  const [book,data,registry] = await Promise.all([load('book?' + encode({ id }),signal),
    load('books',signal),load('facilities',signal)]);
  data.facilities = registry.facilities;
  if (signal.aborted) return;
  const slot = node('div');
  const button = action('展开冻结证据');
  button.addEventListener('click',async () => {
    button.disabled = true;
    try {
      const { showEvidence } = await import('./book-evidence.js');
      if (signal.aborted) return;
      await showEvidence(slot,book,signal);
      if (!signal.aborted) button.hidden = true;
    } catch (error) {
      if (!signal.aborted) slot.replaceChildren(notice(error.message,true));
    } finally { button.disabled = false; }
  });
  main.replaceChildren(node('h1',{},'市级抽查'),cover(book),
    panel(button,slot),replacementPanel(book,data,async body => {
      await write(body);
      if (!signal.aborted) await openBook(main,id,signal);
    }),quarterPanel(book,data,async body => {
      await write(body);
      if (!signal.aborted) await openBook(main,id,signal);
    }),jump('返回抽查列表','/audit'));
}

/* 替换登记放在抽查册旁：只在办册可登记，已结案的册不再改动。 */
function replacementPanel(book,data,commit) {
  if (book.review.closed) return panel(node('h2',{},'设施退役与接替'),
    notice('本册已结案。后续接替请在当前抽查页登记，旧册保持冻结。'));
  const roster = data.facilities ?? [];
  const from = choose('from',roster.map(row => [row.id,row.name + ' · ' + row.village]));
  const seat = book.review.replaced?.[0]?.seat;
  if (seat) from.value = seat;
  const confirm = action('登记退役与接替','submit');
  const feedback = node('div',{ 'aria-live':'polite' });
  const form = node('form',{},
    field('退役设施',from),
    field('接替设施名称',entry('name','',{maxlength:40})),
    field('设施类型',choose('kind',[['闸门','闸门'],['斗渠','斗渠'],['引水口','引水口']])),
    field('接替依据',entry('evidence','',{maxlength:120})),
    field('办理说明',entry('note','',{maxlength:120})),confirm,feedback);
  formAction(form,confirm,async values => {
    try {
      await commit({ ...values, action:'replace', actor:'C1', day:data.day, revision:data.revision });
    } catch (error) {
      feedback.replaceChildren(notice(error.message,true));
    }
  });
  return panel(node('h2',{},'设施退役与接替'),
    node('p',{},'登记后原设施保留历史，新设施进入日巡和月排；本册席位将拆为原址复查与接替补抽两条结论。'),
    form);
}

async function index(main, signal) {
  const data = await load('books',signal);
  if (signal.aborted) return;
  const confirm = action('冻结抽查','submit');
  const feedback = node('div',{ 'aria-live':'polite' });
  const form = node('form',{},
    field('抽查日',quantity('day',data.day,data.day,730)),field('每村席位',quantity('depth',2,1,4)),
    field('抽查说明',entry('note','',{maxlength:120})),confirm,feedback);
  formAction(form,confirm,async values => {
    try {
      const receipt = await write({ ...values, day:Number(values.day), depth:Number(values.depth),
        action:'sample',actor:'C1',revision:data.revision });
      if (!signal.aborted) location.assign('/audit?' + encode({ id:receipt.sample }));
    } catch (error) {
      if (!signal.aborted) feedback.replaceChildren(notice(error.message,true));
    }
  });
  main.replaceChildren(node('h1',{},'市级抽查'),
    panel(node('h2',{},'新建抽查册'),form),
    panel(data.books.length ? grid('已冻结抽查册',['册号','现场日','母体处数','席位数','版本'],
      data.books.map(row => [jump(row.id,'/audit?' + encode({ id:row.id })),row.day,row.population,row.count,row.revision]))
      : notice('尚未冻结抽查册。')));
}

export async function show(main, signal) {
  const id = new URLSearchParams(location.search).get('id');
  if (id) await openBook(main,id,signal);
  else await index(main,signal);
}
