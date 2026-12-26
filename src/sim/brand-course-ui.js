import { $, make, button, csv, download } from './browser.js';
import { createClass, createLearner, selectClass, selectLearner, selectedLearner, classProgress, teamProgress, hasClassroom } from './brand-course.js';

export function mountBrandCourse({edition, getWorkspace, saveWorkspace, getRecords, startLevel, openDialog,
  startCreatorPreset, locale, classroomAllowed=hasClassroom(edition)}) {
  if (edition!=='creator') return {render(){}};
  const txt=(node,value)=>locale.setText(node,String(value));
  if (edition==='creator') {
    $('creator-demo-entry').hidden=false;
    $('creator-quick').onclick=()=>{$('creator-demo-dialog').close();openDialog('quick-dialog');};
    for(const item of $('creator-demo-dialog').querySelectorAll('[data-demo-preset]')) item.onclick=()=>{
      const count=Number($('creator-demo-players').value)===2?2:1;
      $('creator-demo-dialog').close();startCreatorPreset(item.dataset.demoPreset,count);
    };
  }
  if(!classroomAllowed)return {render(){}};
  $('creator-classroom-entry').hidden=false;
  const classPick=$('classroom-select'), learnerPick=$('classroom-learner');
  const status=$('classroom-status');
  const report=(value)=>txt(status,value);
  const fail='無法儲存，請確認瀏覽器允許本機儲存。';
  const renderTable=(host, headers, rows)=>{
    host.replaceChildren();
    const table=make('table');const thead=make('thead');const tr=make('tr');
    for(const label of headers){const th=make('th');txt(th,label);tr.append(th);}
    thead.append(tr);table.append(thead);
    const tbody=make('tbody');
    for(const row of rows){const line=make('tr');for(const item of row){const td=make('td');if(typeof item==='object'&&item!==null&&item.nodeType)td.append(item);else td.textContent=String(item??'—');line.append(td);}tbody.append(line);}
    table.append(tbody);host.append(table);
  };
  const setWorkspace=(next,error)=>{
    if(!next){report(error);return false;}
    if(!saveWorkspace(next)){report(fail);return false;}
    report('');render();return true;
  };
  function render(){
    const state=getWorkspace(), active=state.classes.find(c=>c.id===state.classId);
    const progress=classProgress(state,getRecords());
    classPick.replaceChildren(...(state.classes.length?[]:[make('option',locale.translate('尚未建立班級'),{value:''})]));
    for(const c of state.classes)classPick.append(make('option',c.name,{value:c.id}));
    classPick.value=state.classId??'';
    learnerPick.replaceChildren(make('option',locale.translate('個人練習（不列入班級）'),{value:''}));
    for(const l of active?.learners??[])learnerPick.append(make('option',l.tag,{value:l.id}));
    learnerPick.value=state.learnerId??'';
    $('classroom-add-learner').disabled=!active;
    learnerPick.disabled=!active;
    $('classroom-start-next').disabled=!state.learnerId;
    $('classroom-export').disabled=!progress.length;
    const picked=selectedLearner(state);
    $('classroom-active').textContent=picked ? picked.className+' / '+picked.student+(picked.team?' / '+picked.team:'') : locale.translate('個人練習（不列入班級）');
    $('classroom-active-hud').textContent=picked ? locale.translate('下一次練習學員')+' · '+picked.student : '';
    $('classroom-active-hud').hidden=!picked;
    const rows=progress.map(row=>[row.student,row.team||locale.translate('未分隊'),row.passed+'/30',row.attempts,row.best??'—',row.next??locale.translate('30 級已完成')]);
    renderTable($('classroom-progress'),['學員代號','隊伍','通過關卡','練習次數','最高得分','下一關'],rows);
    renderTable($('classroom-teams'),['隊伍','學員人數','通過關卡總數','練習次數'],teamProgress(progress).map(row=>[locale.translate(row.team),row.learners,row.passed+'/'+(row.learners*30),row.attempts]));
  }
  $('classroom-create').onsubmit=event=>{
    event.preventDefault();const form=event.currentTarget;
    if(setWorkspace(createClass(getWorkspace(),form.elements.namedItem('name').value),'班級名稱無效、重複或已達上限。'))form.reset();
  };
  classPick.onchange=()=>setWorkspace(selectClass(getWorkspace(),classPick.value),'請選擇已建立的班級。');
  $('classroom-learner-create').onsubmit=event=>{
    event.preventDefault();const form=event.currentTarget;
    if(setWorkspace(createLearner(getWorkspace(),form.elements.namedItem('tag').value,form.elements.namedItem('team').value),'學員代號無效、重複或已達上限。'))form.reset();
  };
  learnerPick.onchange=()=>setWorkspace(selectLearner(getWorkspace(),learnerPick.value||null),'請選擇已建立的學員。');
  $('classroom-start-next').onclick=()=>{
    const row=classProgress(getWorkspace(),getRecords()).find(r=>r.learnerId===getWorkspace().learnerId);
    if(!row)return;
    $('creator-classroom-dialog').close();startLevel(row.next??30);
  };
  $('classroom-export').onclick=()=>{
    const records=classProgress(getWorkspace(),getRecords());
    const safe=v=>/^[=+@\-\t\r\n]/.test(String(v??''))?"'"+v:v;
    download('creator-classroom-progress.csv',csv([
      ['學員代號','隊伍','通過關卡','練習次數','最高得分','下一關'],
      ...records.map(row=>[safe(row.student),safe(row.team),row.passed,row.attempts,row.best,row.next])
    ]),'text/csv;charset=utf-8');
  };
  // A learner may be switched only for the next run; the game captures the assignment when started.
  render();return {render};
}
