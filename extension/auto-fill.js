import {parse} from './domain.js';
import {bridgeOrigin,connectionStore,fillLoginCode} from './core.js';
const running=new Set();
// A rough, honest estimate: unlock phone, find the message, type the digits, press Verify.
export const SECONDS_SAVED_PER_CODE=20;
export function automaticRule(origin,settings) {
  if(Object.hasOwn(settings.autoFillSites||{},origin))return settings.autoFillSites[origin]?{...settings.autoFillSites[origin],payments:settings.paymentAutomation||null}:null;
  if(!settings.autoFillEverywhere)return null;
  const domain=parse(new URL(origin).hostname,{allowPrivateDomains:true});
  if((!domain.isIcann&&!domain.isPrivate)||!domain.domainWithoutSuffix)return null;
  return {service:domain.domainWithoutSuffix,channel:null,account:null,automatic:true,payments:settings.paymentAutomation||null};
}
export function automaticCandidate(items,rule,since,now=Date.now()) {
  const matches=(items||[]).filter(item=>
    (!rule.channel?['sms','email'].includes(item.channel):item.channel===rule.channel) && item.secret_type==='code' &&
    (!rule.automatic || (item.channel!=='email'||!!item.account) &&
      // Payment texts hide the merchant name in the preview; the bridge matched it in the full message (and checks again on claim).
      (rule.payment||(item.service_hint?item.service_hint.toLowerCase()===rule.service:new RegExp('(?:^|[^a-z0-9-])'+rule.service+'(?:$|[^a-z0-9-])','i').test(item.preview||'')))) &&
    Date.parse(item.received_at)>=since && Date.parse(item.expires_at)>now && !/withdraw|bank transfer|reset.*password|password.*reset|recover.*account/i.test(item.preview||'') && (rule.payment?!!rule.payments:/payment|transaction|merchant|purchase/i.test(item.preview||'')===false) &&
    (!rule.account || item.account?.toLowerCase()===rule.account.toLowerCase()));
  const open=item=>['available','claimed_by_you'].includes(item.status);
  if(matches.length===1)return open(matches[0])?matches[0]:null;
  // Banks send the same card code by SMS and email at once. Take the pair only if both codes turn out identical.
  const [sms,email]=['sms','email'].map(channel=>matches.find(item=>item.channel===channel));
  return rule.payment&&matches.length===2&&sms&&email&&open(sms)&&open(email)&&Math.abs(Date.parse(sms.received_at)-Date.parse(email.received_at))<=60000?{...sms,twin:email.id}:null;
}
// When no code names the site: the one fresh code that arrived since you started this login, if there is exactly one.
// It fills on a 3-second countdown, unless the code names another company; then it waits for your click.
export function offerCandidate(items,rule,since,now=Date.now()) {
  const fresh=(items||[]).filter(item=>item.secret_type==='code'&&(!rule.channel||item.channel===rule.channel)&&(item.channel!=='email'||!!item.account)&&
    Date.parse(item.received_at)>=since&&Date.parse(item.expires_at)>now);
  const [item]=fresh;
  if(fresh.length!==1||item.status!=='available'||/withdraw|bank transfer|reset.*password|password.*reset|recover.*account|payment|transaction|merchant|purchase|debit|credit/i.test(item.preview||''))return null;
  return {...item,label:codeLabel(item),countdown:!item.service_hint};
}
// "VM-KRNCLB" is how Indian SMS senders look; the brand is the part after the dash.
function codeLabel(item){
  const from=(item.service_hint||(item.sender||'').replace(/<[^>]*>|\S+@\S+/g,'').replace(/^[A-Z]{2}-/,'').replace(/-[A-Z]$/,'').trim()).slice(0,30);
  return from?'Code from '+from[0].toUpperCase()+from.slice(1):item.channel==='sms'?'Code from a text message':'Code from an email';
}
// The site behind an address: login.mybillbook.in -> mybillbook.in, accounts.example.co.in -> example.co.in.
export function siteOf(origin){const parts=new URL(origin).hostname.split('.');const keep=parts.length>2&&parts.at(-1).length===2&&/^(?:co|com|net|org|gov|ac|edu)$/.test(parts.at(-2))?3:2;return parts.slice(-keep).join('.');}
export async function automaticFill(message,sender) {
  if(sender.id!==chrome.runtime.id || !Number.isInteger(sender.frameId) || typeof sender.documentId!=='string' || !sender.tab?.id || !sender.tab.url || running.has(sender.tab.id))return;
  const requestAt=Number(message.requestAt),now=Date.now();
  if(!Number.isFinite(requestAt)||requestAt>now||now-requestAt>120000)return;
  // The site is the tab you are on (the merchant). A card check runs in the bank's own frame inside it: that frame gets the code.
  // A frame from the tab's own site (mybillbook.in/login, accounts.blinkit.com) counts as the page itself; another site's frame does not.
  const origin=bridgeOrigin(new URL(sender.tab.url).origin),frameOrigin=new URL(sender.url).origin,inFrame=siteOf(frameOrigin)!==siteOf(origin),store=await connectionStore();
  if(sender.frameId===0&&frameOrigin!==origin)return;
  const target={tabId:sender.tab.id,documentIds:[sender.documentId]};
  const settings=await store.get(['connection','autoFillSites','autoFillEverywhere','paymentAutomation','autoSubmitLogin','fillSound','pickedBoxes']);
  const {connection}=settings,rule=automaticRule(origin,settings);if(!connection||!rule||rule.automatic&&!await chrome.permissions.contains({origins:['https://*/*']}))return;
  running.add(sender.tab.id);
  try {
    const [active]=await chrome.tabs.query({active:true,lastFocusedWindow:true});
    if(active?.id!==sender.tab.id||new URL(active.url).origin!==origin)return;
    const key=sender.documentId+':'+requestAt;
    const {automaticFills={}}=await chrome.storage.session.get('automaticFills');
    if(automaticFills[sender.tab.id]===key)return;
    const remember=settings.pickedBoxes?.[origin];
    const probe=await chrome.scripting.executeScript({target,func:fillLoginCode,args:[null,frameOrigin,{payments:rule.payments,...(remember?{remember}:{})}]});
    // No box we know, but the page asks for a code: if this site's code arrives, the chip asks you to click the box.
    const pick=!probe[0]?.result?.ok&&probe[0]?.result?.pick===true&&!inFrame;
    // Inside another site's frame, only a card payment check is filled. Login boxes in frames stay manual.
    if(!probe[0]?.result?.ok&&!pick||inFrame&&probe[0].result.payment!==true)return;
    // While you wait for the text, Chrome's on-device AI guesses which box is the code box. Nothing leaves the laptop.
    const suggesting=pick?chrome.scripting.executeScript({target,func:suggestCodeBox}).then(result=>result[0]?.result||null,()=>null):null;
    const request=async(path,body,seconds=10)=>{
      const response=await fetch(connection.origin+path,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+connection.token},body:JSON.stringify(body),credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(seconds*1000)});
      if(!response.ok)throw Error('unavailable');return response.json();
    };
    // A saved site rule wins; otherwise use what the page says next to the box (phone vs email).
    const channel=rule.channel||probe[0].result.channel||null;
    const filter={...(channel?{channel}:{}),...(rule.account?{account:rule.account}:{}),since:new Date(requestAt).toISOString(),max_age_seconds:120,include_claimed:true};
    const payment=probe[0].result.payment===true;
    // The bridge holds this request open and answers the moment any code lands, instead of us asking every few seconds.
    const arrived=await request('/v1/recent',{...filter,wait_seconds:20},30);
    if(!arrived.items?.some(entry=>Date.parse(entry.received_at)>=requestAt))return;
    // Then: does one of them name this site? The bridge checks the full message, not just the preview.
    const named=await request('/v1/recent',{...filter,service:rule.service});
    let item=automaticCandidate(named.items,{...rule,channel,payment},requestAt),offer=null;
    // Only a code that names this site is worth asking you to click a box for.
    if(pick&&item)offer={...item,label:codeLabel(item),countdown:false};
    // None names this site, but exactly one fresh code arrived since you started: offer it with a chip under the box.
    if(!item&&!pick&&rule.automatic&&!payment&&!inFrame)item=offer=offerCandidate(arrived.items,{...rule,channel},requestAt);
    if(!item)return;
    if(offer){
      const suggested=pick?await Promise.race([suggesting,new Promise(resolve=>setTimeout(()=>resolve(null),15000))]):null;
      const [choice]=await chrome.scripting.executeScript({target,func:showCodeChip,args:[suggested||probe[0].result.box||null,offer.label,offer.received_at,offer.countdown,pick,!!suggested]});
      if(choice?.result!=='fill'){
        automaticFills[sender.tab.id]=key;
        await chrome.storage.session.set({automaticFills:Object.fromEntries(Object.entries(automaticFills).slice(-100))});return;
      }
    }
    const current=await store.get(['connection','autoFillSites','autoFillEverywhere','paymentAutomation']);
    if(current.connection?.token!==connection.token||current.connection?.origin!==connection.origin||JSON.stringify(automaticRule(origin,current))!==JSON.stringify(rule))return;
    const claim=await request('/v1/claim',{id:item.id,...(offer&&!pick?{}:{service:rule.service})});
    if(item.twin){const twin=await request('/v1/claim',{id:item.twin,service:rule.service});if(twin.code!==claim.code)return;}
    if(claim.secret_type!=='code'||claim.account!==item.account||!Number.isFinite(Date.parse(claim.expires_at))||Date.parse(claim.expires_at)<=Date.now()||typeof claim.code!=='string')return;
    const [selected]=await chrome.tabs.query({active:true,lastFocusedWindow:true});
    if(selected?.id!==active.id||new URL(selected.url).origin!==origin)return;
    const latest=await store.get(['connection','autoFillSites','autoFillEverywhere','paymentAutomation']);
    if(latest.connection?.token!==connection.token||latest.connection?.origin!==connection.origin||JSON.stringify(automaticRule(origin,latest))!==JSON.stringify(rule))return;
    if(rule.automatic&&!await chrome.permissions.contains({origins:['https://*/*']}))return;
    // Bind the write to the exact document that requested it, not a tab that has navigated.
    const result=await chrome.scripting.executeScript({target,func:fillLoginCode,args:[claim.code,frameOrigin,{payments:rule.payments,expectedPayment:payment,submit:!!offer||settings.autoSubmitLogin!==false,...(remember?{remember}:{}),...(pick?{picked:true}:{})}]});
    if(!result[0]?.result?.ok)return;
    // Remember the box you picked, so next time on this site it fills by itself.
    if(result[0].result.remember){const {pickedBoxes={}}=await store.get('pickedBoxes');await store.set({pickedBoxes:{...pickedBoxes,[origin]:result[0].result.remember}});}
    const pressed=result[0].result.submit;
    automaticFills[active.id]=key;
    await chrome.storage.session.set({automaticFills:Object.fromEntries(Object.entries(automaticFills).slice(-100)),automaticFillStatus:{origin,status:'filled',at:new Date().toISOString()}});
    const {savings={fills:0,seconds:0,since:new Date().toISOString()}}=await store.get('savings');
    const total={...savings,fills:savings.fills+1,seconds:savings.seconds+SECONDS_SAVED_PER_CODE};
    await store.set({savings:total});
    const host=new URL(origin).hostname.replace(/^www\./,'');
    const title=probe[0].result.payment?'Payment code filled':pressed?'Code filled · '+pressed+' pressed':'Code filled';
    try{await chrome.scripting.executeScript({target:{tabId:active.id},func:showSavedToast,args:[title,'OTP Bridge saved you ~'+SECONDS_SAVED_PER_CODE+'s on '+host,formatSaved(total.seconds)+' saved across '+total.fills+' code'+(total.fills===1?'':'s'),settings.fillSound!==false]});}catch{}
  } catch {
    await chrome.storage.session.set({automaticFillStatus:{origin,status:'manual',at:new Date().toISOString()}});
  } finally {running.delete(sender.tab.id);}
}
export async function registerAutomaticSites() {
  const {connection,autoFillSites={},autoFillEverywhere}=await (await connectionStore()).get(['connection','autoFillSites','autoFillEverywhere','paymentAutomation']);
  const registered=await chrome.scripting.getRegisteredContentScripts();
  const own=registered.filter(script=>script.id.startsWith('otp-auto-'));
  if(own.length)await chrome.scripting.unregisterContentScripts({ids:own.map(script=>script.id)});
  if(!connection)return;
  if(autoFillEverywhere && await chrome.permissions.contains({origins:['https://*/*']})){
    await chrome.scripting.registerContentScripts([{id:'otp-auto-all',matches:['https://*/*'],js:['automatic-page.js'],allFrames:true,runAt:'document_start',persistAcrossSessions:true}]);return;
  }
  const origins=[];
  for(const origin of Object.keys(autoFillSites).filter(origin=>autoFillSites[origin]))if(await chrome.permissions.contains({origins:[origin+'/*']}))origins.push(origin);
  if(origins.length)await chrome.scripting.registerContentScripts(origins.map((origin,index)=>({id:'otp-auto-'+index,matches:[origin+'/*'],js:['automatic-page.js'],allFrames:true,runAt:'document_start',persistAcrossSessions:true})));
}

export function formatSaved(seconds) {
  if(seconds<60)return seconds+'s';
  const minutes=Math.round(seconds/60);
  return minutes<60?minutes+' min':Math.floor(minutes/60)+'h '+(minutes%60)+'m';
}
// Runs inside the page, under the code box. Never holds the code: it only says where the code came from.
// Answers 'fill' (click, or the 3-second bar runs out) or 'cancel' (Cancel, Esc, you start typing, or a minute passes).
// Runs inside the page (extension world). Asks Chrome's built-in model which empty box wants the code; the code itself is never shown to it.
export async function suggestCodeBox() {
  const boxes=(globalThis.__otpBridgeCandidates||[]).filter(input=>input.isConnected&&!input.value).slice(0,8);
  globalThis.__otpBridgeSuggested=null;
  if(!boxes.length||!('LanguageModel' in self))return null;
  const options={expectedInputs:[{type:'text',languages:['en']}],expectedOutputs:[{type:'text',languages:['en']}]};
  try{
    // Use the model only if it is already on this computer; never start a download.
    if(await LanguageModel.availability(options)!=='available')return null;
    const clean=text=>(text||'').replace(/\s+/g,' ').trim();
    const near=input=>{let node=input.parentElement;for(let depth=0;node&&depth<5&&clean(node.innerText).length<15;depth++)node=node.parentElement;return clean(node?.innerText).slice(0,120);};
    const list=boxes.map((input,index)=>`${index}: name="${input.name||input.id}" hint="${input.placeholder}" label="${clean(input.getAttribute('aria-label')||[...(input.labels||[])].map(l=>l.innerText).join(' '))}" next to="${near(input)}"`.slice(0,300)).join('\n');
    const page=clean((document.querySelector('[role="dialog"],dialog,[aria-modal="true"]')||document.body).innerText).slice(0,500);
    const session=await LanguageModel.create({...options,initialPrompts:[{role:'system',content:'You find the box where a person types a one-time login code (OTP) that was just sent to them. You get the words on the page and a numbered list of empty text boxes, each with its label, hint and the words right next to it. Pick the box meant for the code. Pick -1 if no box is meant for a code: phone number, email, name, search, address, PIN code, promo or coupon boxes are never it.'}]});
    try{
      const answer=JSON.parse(await session.prompt(`Page words: ${page}\nEmpty boxes:\n${list}\nWhich box gets the one-time code?`,{responseConstraint:{type:'object',properties:{box:{type:'integer',minimum:-1,maximum:boxes.length-1}},required:['box']}}));
      const box=boxes[answer.box];if(!box)return null;
      globalThis.__otpBridgeSuggested=box;
      const r=box.getBoundingClientRect();return {top:r.bottom+scrollY,left:r.left+scrollX};
    }finally{session.destroy();}
  }catch{return null;}
}
export function showCodeChip(box,label,receivedAt,countdown,pick=false,suggested=false) {
  document.getElementById('otp-bridge-chip')?.remove();
  const host=document.createElement('div');host.id='otp-bridge-chip';
  const width=Math.min(430,innerWidth-24);
  Object.assign(host.style,{position:'absolute',zIndex:2147483647,width:width+'px',top:(box?box.top+8:scrollY+innerHeight-150)+'px',left:Math.max(12,Math.min(box?box.left:(innerWidth-width)/2,innerWidth-width-12))+scrollX+'px'});
  const root=host.attachShadow({mode:'closed'});
  root.innerHTML=`<style>
  .c{position:relative;overflow:hidden;display:flex;gap:12px;align-items:center;padding:12px 12px 14px;border-radius:16px;background:#14170f;color:#f1f2e9;font:13px/1.35 -apple-system,system-ui,sans-serif;box-shadow:0 14px 40px rgba(0,0,0,.35),0 0 0 1px rgba(215,247,139,.2);animation:in .35s cubic-bezier(.2,1.3,.3,1) both}
  .c:before{content:'';position:absolute;left:24px;top:-6px;width:12px;height:12px;background:#14170f;transform:rotate(45deg)}
  .i{flex:none;width:34px;height:34px;border-radius:11px;background:#d7f78b;color:#14170f;display:grid;place-items:center;font-weight:900;font-size:15px}
  .t{flex:1;min-width:0}b,span{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}b{font-size:14px}span{color:#b9c2ad;font-size:12px}span.w{color:#f3c86b}
  button{flex:none;font:inherit;font-weight:700;border:0;border-radius:99px;padding:7px 12px;cursor:pointer}.f{background:#d7f78b;color:#14170f}.x{background:transparent;color:#b9c2ad}.x:hover{color:#fff}
  .bar{position:absolute;left:0;bottom:0;height:3px;width:100%;background:#d7f78b;transform-origin:left;animation:drain 3s linear forwards}
  .c:hover .bar{animation-play-state:paused}.p:not(.s) .f,.p:not(.s):before{display:none}
  @keyframes drain{to{transform:scaleX(0)}}@keyframes in{from{opacity:0;transform:translateY(-6px) scale(.97)}}
  </style><div class="c${pick?' p':''}${suggested?' s':''}" role="dialog" aria-label="OTP Bridge"><div class="i">#</div><div class="t"><b></b><span></span></div><button class="f"></button><button class="x">Cancel</button>${countdown?'<div class="bar"></div>':''}</div>`;
  const [title,line,fill,cancel,bar]=['b','span','.f','.x','.bar'].map(selector=>root.querySelector(selector));
  title.textContent=label;fill.textContent=countdown?'Fill now':'Fill & go';
  const started=Date.now();
  const age=()=>Math.max(0,Math.round((Date.now()-Date.parse(receivedAt))/1000))+'s ago';
  const tick=()=>{line.textContent=suggested?age()+' · fill this box?':pick?age()+' · click the code box to fill it':countdown?age()+' · filling in '+Math.max(1,Math.ceil(3-(Date.now()-started)/1000))+'s':age()+' · not this site’s name';};
  if(!countdown&&!pick)line.className='w';
  tick();const timer=setInterval(tick,250);
  document.documentElement.append(host);
  return new Promise(resolve=>{
    const done=answer=>{clearInterval(timer);clearTimeout(expire);removeEventListener('keydown',key,true);removeEventListener('pointerdown',choose,true);host.remove();resolve(answer);};
    const key=event=>{if(event.isTrusted&&(event.key==='Escape'||!pick&&!event.composedPath().includes(host)))done('cancel');};
    // Pick mode: the box you click is the one that gets the code. The fill step reads it from this (extension-only) world.
    const choose=event=>{const input=event.composedPath()[0];if(event.isTrusted&&input instanceof HTMLInputElement&&['text','tel','number'].includes(input.type)){globalThis.__otpBridgePicked=input;removeEventListener('pointerdown',choose,true);done('fill');}};
    if(pick)addEventListener('pointerdown',choose,true);
    const expire=setTimeout(()=>done('cancel'),60000);
    addEventListener('keydown',key,true);
    fill.addEventListener('click',event=>{if(!event.isTrusted)return;if(suggested)globalThis.__otpBridgePicked=globalThis.__otpBridgeSuggested;done('fill');});
    cancel.addEventListener('click',event=>{if(event.isTrusted)done('cancel');});
    bar?.addEventListener('animationend',()=>done('fill'));
  });
}
// Runs inside the page. Shadow DOM keeps the site's CSS out and ours in.
export function showSavedToast(title,line,total,sound) {
  document.getElementById('otp-bridge-toast')?.remove();
  const host=document.createElement('div');host.id='otp-bridge-toast';
  const root=host.attachShadow({mode:'closed'});
  const sparks=Array.from({length:12},(_,i)=>`<i style="--a:${i*30}deg;--d:${38+(i%3)*10}px"></i>`).join('');
  root.innerHTML=`<style>
  .t{position:fixed;z-index:2147483647;left:50%;bottom:28px;transform:translateX(-50%);display:flex;gap:14px;align-items:center;width:max-content;max-width:calc(100vw - 32px);padding:16px 22px 16px 16px;border-radius:20px;background:#14170f;color:#f1f2e9;font:14px/1.35 -apple-system,system-ui,sans-serif;box-shadow:0 18px 50px rgba(0,0,0,.4),0 0 0 1px rgba(215,247,139,.18);animation:in .55s cubic-bezier(.2,1.4,.3,1) both,out .35s ease-in 4.6s forwards}
  .m{position:relative;flex:none;width:44px;height:44px;border-radius:14px;background:#d7f78b;display:grid;place-items:center;animation:pop .5s .15s cubic-bezier(.2,1.6,.3,1) both}
  .m svg{width:24px;height:24px}.m path{fill:none;stroke:#14170f;stroke-width:3.2;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:30;stroke-dashoffset:30;animation:draw .35s .35s ease-out forwards}
  .m i{position:absolute;left:50%;top:50%;width:6px;height:6px;margin:-3px;border-radius:50%;background:#d7f78b;opacity:0;animation:spark .7s .4s ease-out forwards}
  .m i:nth-child(3n){background:#fff}.m i:nth-child(3n+1){background:#9be15d}
  b{display:block;font-size:15px}span{display:block;color:#b9c2ad;font-size:13px}em{display:block;font-style:normal;color:#d7f78b;font-size:12px;margin-top:3px}
  .p{flex:none;margin-left:6px;padding:5px 10px;border-radius:99px;background:#d7f78b;color:#14170f;font-weight:800;font-size:13px;animation:pop .45s .55s cubic-bezier(.2,1.6,.3,1) both}
  @keyframes in{from{opacity:0;transform:translate(-50%,40px) scale(.9)}}@keyframes out{to{opacity:0;transform:translate(-50%,20px) scale(.96)}}
  @keyframes pop{from{transform:scale(0)}}@keyframes draw{to{stroke-dashoffset:0}}
  @keyframes spark{0%{opacity:1;transform:rotate(var(--a)) translateY(0)}100%{opacity:0;transform:rotate(var(--a)) translateY(calc(-1*var(--d))) scale(.4)}}
  @media(prefers-reduced-motion:reduce){*,.t{animation-duration:1ms!important;animation-delay:0s!important}.t{animation:out .3s ease-in 4.6s forwards}.m path{stroke-dashoffset:0}}
  </style><div class="t" role="status"><div class="m">${sparks}<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div><div><b></b><span></span><em></em></div><div class="p"></div></div>`;
  root.querySelector('b').textContent=title;root.querySelector('span').textContent=line;root.querySelector('em').textContent=total;
  root.querySelector('.p').textContent='+'+(line.match(/~(\d+s)/)?.[1]||'time');
  document.documentElement.append(host);
  setTimeout(()=>host.remove(),5200);
  if(!sound)return;
  // A soft two-note chime, made on the spot: no audio file, nothing downloaded.
  try{
    const audio=new AudioContext(),start=audio.currentTime+.32;
    [[880,0],[1318.5,.11]].forEach(([freq,delay])=>{
      const tone=audio.createOscillator(),level=audio.createGain();
      tone.type='sine';tone.frequency.value=freq;tone.connect(level);level.connect(audio.destination);
      level.gain.setValueAtTime(0,start+delay);level.gain.linearRampToValueAtTime(.12,start+delay+.015);level.gain.exponentialRampToValueAtTime(.0001,start+delay+.5);
      tone.start(start+delay);tone.stop(start+delay+.55);
    });
    setTimeout(()=>audio.close(),1500);
  }catch{}
}
