import {readCloudLease} from './cloud-play.js';
const $=id=>document.getElementById(id);
const node=(tag,text)=>{const n=document.createElement(tag);n.textContent=text;return n;};
export function mountLeagueStandings() {
  const entry=$('league-standings-entry'),dialog=$('league-standings-dialog');
  if(!entry||!dialog||!document.body.hasAttribute('data-cloud-accounts')||!readCloudLease()?.features?.competitiveRooms)return;
  entry.hidden=false;
  let data;
  function rows(target,values) {
    const table=node('table',''),head=node('thead',''),hr=node('tr','');
    for(const label of ['名次','識別碼','積分','場次','勝','和','敗'])hr.append(node('th',label));head.append(hr);table.append(head);
    const body=node('tbody','');for(const r of values){const tr=node('tr','');const mine=r.id===data?.myPilotId||r.members?.includes(data?.myPilotId);if(mine)tr.classList.add('my-rank');for(const text of [r.rank,r.id+(mine?'（我的）':''),r.points,r.played,r.won,r.draw,r.lost])tr.append(node('td',String(text)));body.append(tr);}
    table.append(body);target.replaceChildren(values.length?table:node('p','尚無符合資格的比賽。'));
  }
  function draw() {
    const period=$('league-period').value;
    const set=data?.periods?.[period];if(!set)return;
    $('league-champion-heading').textContent={month:'月冠軍（已結束月份）',quarter:'季冠軍（已結束季度）',year:'年度總冠軍（已結束年度）'}[period];
    $('league-my-pilot').hidden=!data.myPilotId;
    $('league-my-pilot').textContent=data.myPilotId?'我的飛手識別碼：'+data.myPilotId:'';

    $('league-period-status').textContent=set.current+' · '+set.matches+' 場已計分比賽';
    rows($('league-personal'),set.personal);rows($('league-teams'),set.teams);
    const champions=$('league-champions');champions.replaceChildren(...(set.champions.length?set.champions.map(p=>{
      const box=node('section','');box.append(node('h4',p.period+' · '+p.matches+' 場'),
        node('p','個人冠軍：'+p.personal.map(x=>x.id+'（'+x.points+' 分）').join('、')),
        node('p','隊伍冠軍：'+p.teams.map(x=>x.id+'（'+x.points+' 分）').join('、')));return box;
    }):[node('p','尚無已結束且有有效比賽的期間。')]));
  }
  async function refresh(){
    const status=$('league-status');status.textContent='更新中…';
    try{const response=await fetch('/api/cloud/league/standings',{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(8000)});
      if(!response.ok)throw Error();data=await response.json();draw();status.textContent='';}
    catch{data=null;status.textContent='無法讀取排名，請確認玩家授權及網路。';for(const id of ['league-personal','league-teams','league-champions'])$(id).replaceChildren();$('league-period-status').textContent='';$('league-my-pilot').hidden=true;}
  }
  entry.onclick=()=>{if(!dialog.open)dialog.showModal();refresh();};
  $('league-refresh').onclick=refresh;$('league-period').onchange=draw;
}
