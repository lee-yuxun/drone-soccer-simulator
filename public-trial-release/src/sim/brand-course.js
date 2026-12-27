// Brand-specific local classroom / demo state. No cloud roster or grading claims.
const VALID_ACCOUNT = /^[a-f0-9]{64}$/;
const VALID_ID = /^[a-z0-9-]{1,64}$/i;
const validId = value => typeof value==='string' && VALID_ID.test(value);
const clean = (value, max = 24) => String(value ?? '').trim().slice(0,max);
const safeText = value => clean(value).replace(/^[=+@\-\t\r\n]+/,'').trim();
const same = (a,b) => a.toLocaleLowerCase() === b.toLocaleLowerCase();
const id = () => globalThis.crypto.randomUUID();

export function brandStorageKey(edition, accountId, key) {
  if (!['league','creator'].includes(edition) || !VALID_ACCOUNT.test(accountId)) return null;
  return 'account-edition:' + edition + ':' + accountId + ':' + key;
}
export function emptyClassroom() { return {version:1, classes:[], classId:null, learnerId:null}; }
export function normalizeClassroom(value) {
  if (value?.version !== 1 || !Array.isArray(value.classes)) return emptyClassroom();
  const ids = new Set();
  const classes = [];
  for (const row of value.classes.slice(0,30)) {
    if (!validId(row?.id) || ids.has(row.id) || !safeText(row.name)) continue;
    ids.add(row.id);
    const learners = [];
    for (const learner of (Array.isArray(row.learners) ? row.learners : []).slice(0,100)) {
      if (!validId(learner?.id) || ids.has(learner.id) || !safeText(learner.tag)) continue;
      ids.add(learner.id);
      learners.push({id:learner.id,tag:safeText(learner.tag),team:safeText(learner.team)});
    }
    classes.push({id:row.id,name:safeText(row.name),learners});
  }
  const active = classes.find(c=>c.id===value.classId);
  return {version:1,classes,classId:active?.id??null,
    learnerId:active?.learners.some(l=>l.id===value.learnerId)?value.learnerId:null};
}
export function createClass(workspace, name, newId = id()) {
  name=safeText(name);
  if (!name || workspace.classes.length>=30 || !validId(newId) ||
      workspace.classes.some(c=>same(c.name,name)||c.id===newId)) return null;
  return {...workspace,classes:[...workspace.classes,{id:newId,name,learners:[]}],classId:newId,learnerId:null};
}
export function selectClass(workspace, classId) {
  return workspace.classes.some(c=>c.id===classId) ? {...workspace,classId,learnerId:null} : null;
}
export function createLearner(workspace, tag, team, newId = id()) {
  tag=safeText(tag);team=safeText(team);
  const selected=workspace.classes.find(c=>c.id===workspace.classId);
  if (!selected || !tag || selected.learners.length>=100 || !validId(newId) ||
      workspace.classes.some(c=>c.id===newId||c.learners.some(l=>l.id===newId)) ||
      selected.learners.some(l=>same(l.tag,tag))) return null;
  return {...workspace, learnerId:newId, classes:workspace.classes.map(c=>c===selected ?
    {...c,learners:[...c.learners,{id:newId,tag,team}]} : c)};
}
export function selectLearner(workspace, learnerId) {
  const selected=workspace.classes.find(c=>c.id===workspace.classId);
  return learnerId===null || selected?.learners.some(l=>l.id===learnerId) ? {...workspace,learnerId} : null;
}
export function selectedLearner(workspace) {
  const active=workspace.classes.find(c=>c.id===workspace.classId);
  const learner=active?.learners.find(l=>l.id===workspace.learnerId);
  return learner ? {classId:active.id,learnerId:learner.id,className:active.name,student:learner.tag,team:learner.team} : null;
}
export function classProgress(workspace, records = []) {
  const active=workspace.classes.find(c=>c.id===workspace.classId);
  if (!active) return [];
  return active.learners.map(learner=>{
    const attempts=records.filter(r=>r&&r.classId===active.id && r.learnerId===learner.id &&
      Number.isInteger(r.level) && r.level>=1 && r.level<=30 && Number.isFinite(r.score));
    const passed=new Set(attempts.filter(r=>r.pass===true).map(r=>r.level));
    const next=Array.from({length:30},(_,i)=>i+1).find(level=>!passed.has(level))??null;
    return {learnerId:learner.id,student:learner.tag,team:learner.team,passed:passed.size,attempts:attempts.length,
      best:attempts.length?Math.max(...attempts.map(row=>row.score)):null,next};
  });
}
export function teamProgress(progress) {
  const teams=new Map();
  for (const row of progress) {
    const name=row.team||'未分隊';
    const summary=teams.get(name)??{team:name,learners:0,passed:0,attempts:0};
    summary.learners++;summary.passed+=row.passed;summary.attempts+=row.attempts;teams.set(name,summary);
  }
  return [...teams.values()];
}
export const creatorDemoPresets = Object.freeze({
  display: Object.freeze({mode:'free',camera:'sideline'}),
  obstacle: Object.freeze({mode:'relay',variant:'obstacles',seconds:60}),
  crossing: Object.freeze({mode:'relay',variant:'cross',seconds:60}),
  scoring: Object.freeze({mode:'relay',variant:'brush',seconds:60})
});

// Classroom and named training records are the creator edition only.
export const hasClassroom = edition => edition === 'creator';
