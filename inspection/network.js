export const holders = {
  A1: { village: '东埂', name: '梁值勤' },
  B1: { village: '西渠', name: '黎值勤' },
  T1: { village: null, name: '镇管护岗' },
  C1: { village: null, name: '市抽查岗' },
};

export const reaches = [
  { id: 'D01', name: '东埂主闸', village: '东埂', kind: '闸门', upstream: null, high: true },
  { id: 'D02', name: '北田斗渠', village: '东埂', kind: '斗渠', upstream: 'D01', high: true },
  { id: 'D03', name: '新圩引水口', village: '东埂', kind: '引水口', upstream: 'D02', high: false },
  { id: 'D04', name: '南侧浅渠', village: '东埂', kind: '斗渠', upstream: 'D01', high: false },
  { id: 'X01', name: '西渠进口', village: '西渠', kind: '引水口', upstream: null, high: true },
  { id: 'X02', name: '西渠末端闸', village: '西渠', kind: '闸门', upstream: 'X01', high: false },
  { id: 'X03', name: '稻田补水渠', village: '西渠', kind: '斗渠', upstream: 'X02', high: false },
  { id: 'X04', name: '横坡分水闸', village: '西渠', kind: '闸门', upstream: 'X01', high: true },
];

export const indexed = Object.fromEntries(reaches.map(row => [row.id, row]));

/* 在用设施：静态渠系叠加接替设施，减去已退役设施。 */
export function facilitiesOf(state) {
  const added = Object.values(state?.facilities ?? {});
  return [...reaches, ...added].map(row => ({ ...row,
    upstream: state?.upstream?.[row.id] ?? row.upstream }));
}
export function facilityOf(state, id) {
  return facilitiesOf(state).find(row => row.id === id) ?? null;
}
export function activeFacilities(state, version = Infinity) {
  const gone = state?.retired ?? {};
  return facilitiesOf(state).filter(row => {
    if (row.since && row.since > version) return false;
    const closed = gone[row.id];
    return !(closed && closed.seq <= version);
  });
}
export function facilityIndex(state, version = Infinity) {
  return Object.fromEntries(activeFacilities(state, version).map(row => [row.id, row]));
}
/* 按冻结版本回放上游：退役与加入都只在对应版本之后生效。 */
export function chainAt(state, id, version) {
  const index = facilityIndex(state, version);
  const parents = [];
  let step = index[id];
  while (step?.upstream && index[step.upstream]) {
    step = index[step.upstream];
    parents.push(step.id);
  }
  return parents;
}
export function chainOf(state, id) {
  const index = facilityIndex(state);
  const parents = [];
  let step = index[id];
  while (step?.upstream && index[step.upstream]) {
    step = index[step.upstream];
    parents.push(step.id);
  }
  return parents;
}
export function wardenOf(state, id) {
  const reach = facilityOf(state, id);
  return reach ? Object.entries(holders).find(([, user]) => user.village === reach.village)?.[0] ?? null : null;
}
export function responsibility(state, id) {
  const reach = facilityOf(state, id);
  const actor = wardenOf(state, id);
  return { reach: reach?.id ?? id, name: reach?.name ?? null, village: reach?.village ?? null,
    actor, holder: actor ? holders[actor].name : null };
}
export const issues = {
  silt: { label: '淤堵', interrupts: true, needs: '疏通后水深记录' },
  gate: { label: '闸门故障', interrupts: true, needs: '启闭行程记录' },
  erosion: { label: '护坡破损', interrupts: false, needs: '修补验收记录' },
};
export const verdicts = {
  new: '待派工', assigned: '维修中', test: '待独立复验', closed: '已恢复',
};
export const clocks = {
  daily: { name: '村级日巡', interval: 1 },
  monthly: { name: '镇级月排', interval: 30 },
};
export const journalLabels = {
  observe: '登记巡查', assign: '安排维修', repair: '提交实修', verify: '现场复验', sample: '冻结抽查',
  replace: '登记设施替换', check:'登记抽查核验', end:'抽查结案', settle:'登记原址澄清',
};

export function chain(id) {
  const parents = [];
  while (indexed[id]?.upstream) {
    id = indexed[id].upstream;
    parents.push(id);
  }
  return parents;
}
