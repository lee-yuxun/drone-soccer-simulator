// One calibration session for all seats. Each controller has its own baseline and
// direction; a phase only advances after every controller returns to its center.
import {startPadCalibration, updatePadCalibration, padButtonStates, padPressEdges, changedArmAxes, padCommands, padCommandLabels, validArmSwitch} from './gamepad.js';
export const padKey = pad => pad.index + ':' + pad.id;
export const quickSeatStorageKey = (seat, key) => 'drone-soccer:quick-seat-' + seat + ':' + key;
export const groupProfileKey = (pad, mode) => 'device:' + pad.id + (mode === 1 ? ':mode1' : '') + ':port:' + pad.index;
export const controllerByKey = (pads, key) => Array.from(pads ?? []).find(p=>p && p.connected!==false && padKey(p)===key);
const object = value => value && typeof value==='object' && !Array.isArray(value) ? value : {};
const get = (storage,key) => object(JSON.parse(storage.getItem(key) || '{}'));
export function readGroupProfile(storage,seat,pad,mode){
  try {
    const settings=get(storage,quickSeatStorageKey(seat,'controls'));
    const profile=settings.padProfiles?.[groupProfileKey(pad,mode)];
    if(!profile || !Array.isArray(profile.axes) || profile.axes.length!==4 || new Set(profile.axes).size!==4 ||
       !profile.axes.every(a=>Number.isInteger(a)&&a>=0&&a<pad.axes.length) ||
       !Array.isArray(profile.centers)||profile.centers.length!==4||profile.centers.some(c=>!Number.isFinite(c)||Math.abs(c)>.85)||
       !Array.isArray(profile.reverse)||profile.reverse.length!==4||profile.reverse.some(v=>typeof v!=='boolean')) return null;
    return {...profile,deadzone:Number.isFinite(profile.deadzone)&&profile.deadzone>=0&&profile.deadzone<=.3?profile.deadzone:.08};
  }catch{return null;}
}
export function readGroupMode(storage,seat){
  try{return get(storage,quickSeatStorageKey(seat,'controls')).stickMode===1?1:2;}catch{return 2;}
}
export function readGroupBindings(storage,seat,pad){
  try{return object(get(storage,quickSeatStorageKey(seat,'pad-button-bindings'))[JSON.stringify([0,pad.id])]);}catch{return {};}
}
export function beginGroupCalibration(pads,keys,modes){
  if(keys.length<2||keys.length>4||new Set(keys).size!==keys.length||modes.length!==keys.length) return null;
  const selected=keys.map(key=>controllerByKey(pads,key));
  if(selected.some(p=>!p||p.axes.length<4))return null;
  return {step:0,done:false,error:'',seats:selected.map((pad,i)=>({key:keys[i],mode:modes[i]===1?1:2,
    calibration:startPadCalibration(pad.axes)}))};
}
export function pollGroupCalibration(run,pads){
  if(!run||run.done||run.error)return run;
  for(const seat of run.seats){
    const pad=controllerByKey(pads,seat.key),c=seat.calibration;
    if(!pad||pad.axes.length!==c.baseline.length){run.error='控制器已斷線或變更；請重新開始集中校正。';return run;}
    // A fast seat must wait for all other seats before accepting the next axis.
    if(c.axes.length===run.step||c.returning)updatePadCalibration(c,pad.axes);
    if(c.error){run.error='玩家 '+(run.seats.indexOf(seat)+1)+'：'+c.error;return run;}
  }
  if(run.seats.every(s=>s.calibration.axes.length===run.step+1&&!s.calibration.returning)){
    run.step++;
    if(run.step===4)run.done=true;
  }
  return run;
}
export function groupCalibrationProfiles(run,prior=[]){
  if(!run?.done||run.error)return null;
  return run.seats.map((s,i)=>({axes:[...s.calibration.axes],centers:[...s.calibration.centers],
    reverse:[...s.calibration.reverse],deadzone:0}));
}
export function saveGroupConfiguration(storage,pads,keys,modes,profiles,bindings){
  if(keys.length!==profiles.length||keys.length!==bindings.length||modes.length!==keys.length||new Set(keys).size!==keys.length)return false;
  const changes=[];
  try {
    for(let i=0;i<keys.length;i++){
      const pad=controllerByKey(pads,keys[i]),profile=profiles[i];
      if(!pad||!profile||profile.axes.length!==4||new Set(profile.axes).size!==4||profile.axes.some(a=>!Number.isInteger(a)||a<0||a>=pad.axes.length))return false;
      const controlKey=quickSeatStorageKey(i+1,'controls'),shortcutKey=quickSeatStorageKey(i+1,'pad-button-bindings');
      const prev=get(storage,controlKey),links=get(storage,shortcutKey);
      changes.push([controlKey,JSON.stringify({...prev,stickMode:modes[i],padProfiles:{...object(prev.padProfiles),[groupProfileKey(pad,modes[i])]:profile}})]);
      changes.push([shortcutKey,JSON.stringify({...links,[JSON.stringify([0,pad.id])]:bindings[i]})]);
    }
    const original=changes.map(([key])=>[key,storage.getItem(key)]);
    try{for(const [key,value] of changes)storage.setItem(key,value);}
    catch{for(const [key,value] of original){try{if(value===null)storage.removeItem(key);else storage.setItem(key,value);}catch{}}return false;}
    return true;
  }catch{return false;}
}
// Optional, synchronized action assignment: each seat learns only its own signal.
export function beginGroupButtonLearning(pads,keys,command){
  if(!Object.hasOwn(padCommandLabels,command))return null;
  const selected=keys.map(key=>controllerByKey(pads,key));
  if(selected.some(p=>!p))return null;
  return {command,seats:selected.map((p,i)=>({key:keys[i],previous:padButtonStates(p),baseline:[...p.axes],candidate:null,stable:null}))};
}
export function pollGroupButtonLearning(run,pads,profiles,bindings,now){
  if(!run)return;
  for(const [i,s] of run.seats.entries()){
    if(s.candidate!==null)continue;
    const pad=controllerByKey(pads,s.key);if(!pad)continue;
    const states=padButtonStates(pad,s.previous),edges=padPressEdges(s.previous,states,false);s.previous=states;
    const map=bindings[i]??{},used=padCommands(pad,map);
    if(edges.length===1&&!used.some(([name,index])=>name!==run.command&&index===edges[0])){s.candidate=edges[0];continue;}
    if(edges.length)continue;
    const axes=changedArmAxes(pad,profiles[i],s.baseline);
    if(axes.length!==1){s.stable=null;continue;}
    const v=axes[0],usedSwitches={arm:map.armSwitch,...map.itemSwitches};
    if(Object.entries(usedSwitches).some(([name,other])=>name!==run.command&&other?.axis===v.axis))continue;
    if(!s.stable||s.stable.axis!==v.axis||Math.abs(s.stable.on-v.on)>.12){s.stable={...v,since:now};continue;}
    if(now-s.stable.since>=180&&validArmSwitch(pad,profiles[i],v))s.candidate=v;
  }
}
export function applyGroupButtonLearning(run,bindings){
  return bindings.map((old,i)=>{
    const candidate=run?.seats[i]?.candidate;if(candidate===null||candidate===undefined)return old;
    const next={...old,itemSwitches:{...old.itemSwitches}};
    if(typeof candidate==='number'){
      next[run.command]=candidate;if(run.command==='arm')delete next.armSwitch;else delete next.itemSwitches[run.command];
    }else{
      next[run.command]=null;if(run.command==='arm')next.armSwitch=candidate;else next.itemSwitches[run.command]=candidate;
    }
    return next;
  });
}
