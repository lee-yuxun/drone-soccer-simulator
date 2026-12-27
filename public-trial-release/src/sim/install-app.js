// Optional installation experience. Entitlements are always enforced by the server.
const panel=globalThis.document?.getElementById('app-install-panel');
const button=globalThis.document?.getElementById('app-install');
const help=globalThis.document?.getElementById('app-install-help');
export function installPlatform(ua,maxTouchPoints=0){
  if(/iPhone|iPad|iPod/i.test(ua)||(/Macintosh/i.test(ua)&&maxTouchPoints>1))return 'ios';
  return /Android/i.test(ua)?'android':'desktop';
}
const strings={
 'zh-Hant':{button:'安裝 App',ios:'在 Safari 點選分享 ⬆，選「加入主畫面」；之後以圖示開啟。仍須連網登入。',android:'開啟 Chrome 的選單 ⋮，選「安裝應用程式」或「加到主畫面」。仍須連網登入。',desktop:'從瀏覽器網址列安裝圖示或選單選「安裝應用程式」。若未提供，請使用支援的瀏覽器。仍須連網登入。'},
 en:{button:'Install app',ios:'In Safari, tap Share ⬆, then Add to Home Screen. Launch with the icon. Sign-in requires internet.',android:'Open the Chrome menu ⋮ and select Install app or Add to Home screen. Sign-in requires internet.',desktop:'Use the browser’s install icon or Install app menu. If unavailable, switch to a supported browser. Internet is required to sign in.'},
 vi:{button:'Cài ứng dụng',ios:'Trong Safari, chọn Chia sẻ ⬆ rồi Thêm vào màn hình chính. Mở bằng biểu tượng ứng dụng. Cần mạng để đăng nhập.',android:'Mở menu Chrome ⋮ và chọn Cài ứng dụng hoặc Thêm vào màn hình chính. Cần mạng để đăng nhập.',desktop:'Chọn biểu tượng cài đặt hoặc Cài ứng dụng trong menu trình duyệt. Nếu không có, hãy dùng trình duyệt hỗ trợ. Cần mạng để đăng nhập.'}
};
if(panel&&button&&help&&window.top===window&&window.isSecureContext){
  let pending;
  const standalone=matchMedia('(display-mode: standalone)');
  const installed=()=>standalone.matches||navigator.standalone===true;
  const platform=installPlatform(navigator.userAgent,navigator.maxTouchPoints);
  panel.dataset.localeSkip='';
  const updateText=()=>{const t=strings[document.documentElement.lang]??strings['zh-Hant']; button.textContent=t.button; help.textContent=t[platform];};
  const sync=()=>{panel.hidden=installed();};
  window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();pending=event;sync();});
  window.addEventListener('appinstalled',()=>{pending=undefined;panel.hidden=true;help.hidden=true;});
  standalone.addEventListener('change',sync);
  new MutationObserver(updateText).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
  button.onclick=async()=>{
    if(installed()){sync();return;}
    if(pending){const event=pending;pending=undefined;try{await event.prompt();await event.userChoice;}catch{help.hidden=false;}sync();}
    else help.hidden=!help.hidden;
  };
  updateText();sync();
  if('serviceWorker' in navigator)navigator.serviceWorker.register(new URL('../../service-worker.js',import.meta.url),{scope:'./',updateViaCache:'none'}).catch(()=>{});
}
