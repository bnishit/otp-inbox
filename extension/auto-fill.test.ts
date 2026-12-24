import {test,expect} from 'bun:test';
import {readFileSync} from 'node:fs';
import {parse} from './domain.js';
import {automaticCandidate,automaticRule,formatSaved,offerCandidate,siteOf} from './auto-fill.js';
import {bridgeOrigin,bridgeHeaders,fillLoginCode} from './core.js';
const now=Date.now(),since=now-1000,rule={service:'Blinkit',channel:'sms',account:null};
const item=(id='sms')=>({id,secret_type:'code',channel:'sms',account:null,status:'available',received_at:new Date(now).toISOString(),expires_at:new Date(now+60000).toISOString()});
test('automatic fill needs one fresh code; review-only, duplicate, expired and wrong-account entries cannot be guessed',()=>{
 expect(automaticCandidate([item()],rule,since)?.id).toBe('sms');
 for(const items of [[item(),item('two')],[{...item(),status:'needs_review'}],[{...item(),preview:'Code to confirm payment'}],[item(),{...item('review'),status:'needs_review'}],[{...item(),expires_at:new Date(now-1).toISOString()}]])expect(automaticCandidate(items,rule,since)).toBeNull();
 expect(automaticCandidate([item()],rule,now+1)).toBeNull();
 expect(automaticCandidate([{...item(),channel:'email',account:'other@example.test'}],{...rule,channel:'email',account:'owner@example.test'},since)).toBeNull();
});
function fixture(options:any={}) {
 const state:any={connection:{origin:'https://bridge.example.test',token:'synthetic-browser-reader'},autoFillSites:{'https://blinkit.com':rule}},session:any={},calls:any[]=[];
 const sender:any={id:'extension',frameId:0,documentId:'document-one',url:'https://blinkit.com/',tab:{id:1,url:'https://blinkit.com/'},...options.sender};
 Object.assign(state,options.settings||{});
 let active:any={id:1,url:'https://blinkit.com/'};
 const chrome:any={permissions:{contains:async(value:any)=>value.origins?options.sitePermission!==false:options.alerts!==false},notifications:{create:async(id:any,value:any)=>{if(options.notificationFailure)throw Error('unavailable');calls.push(['notification',value]);}},runtime:{id:'extension'},tabs:{query:async()=>[active]},storage:{session:{get:async()=>session,set:async(v:any)=>Object.assign(session,v)}},scripting:{executeScript:async(value:any)=>{calls.push(['script',value.args,value.target,value.func?.name]);if(value.func?.name==='showCodeChip')return [{result:options.chip}];if(value.func?.name==='suggestCodeBox')return [{result:options.suggest??null}];const probe=value.args?.[0]===null;return [{result:{ok:probe&&options.pick?false:options.fields!==false,pick:options.pick,payment:options.payment===true,channel:options.channel,...(!probe&&options.remember?{remember:options.remember}:{})}}];}}};
 const store={get:async()=>state};
 const fetcher=async(url:string,init:any)=>{calls.push(['fetch',url,JSON.parse(init.body)]);if(url.endsWith('/v1/claim')){if(options.navigate)active={id:1,url:'https://other.example.test/'};if(options.disconnect)delete state.connection;const body=JSON.parse(init.body);return Response.json({...(options.items||[item()]).find((i:any)=>i.id===body.id),code:options.codes?.[body.id]??'1357',...options.claim});}return Response.json({items:options.items||[item()]});};
 const source=readFileSync(new URL('./auto-fill.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replaceAll('export ','');
 const fn=new Function('chrome','fetch','connectionStore','bridgeOrigin','bridgeHeaders','fillLoginCode','automaticRule','parse',source+'\nreturn automaticFill;')(chrome,fetcher,async()=>({...store,set:async(v:any)=>Object.assign(state,v)}),bridgeOrigin,bridgeHeaders,fillLoginCode,automaticRule,parse);
 return {state,session,calls,run:()=>fn({requestAt:since},sender)};
}
test('opted-in active login fills the exact document once without a watch or manual fill click',async()=>{
 const f=fixture();await f.run();await f.run();
 expect(f.calls.filter(c=>c[0]==='fetch'&&c[1].endsWith('/v1/claim'))).toHaveLength(1);
 expect(f.calls.filter(c=>c[0]==='script')[1][2]).toEqual({tabId:1,documentIds:['document-one']});
 expect(f.session.automaticFillStatus.status).toBe('filled');expect(JSON.stringify(f.session)).not.toContain('1357');
 expect(f.calls.filter(c=>c[0]==='fetch')[1][2]).toMatchObject({service:'Blinkit',channel:'sms',since:new Date(since).toISOString()});
});
test('untrusted pages, subframes, missing document IDs, unenabled sites and unclear fields never claim',async()=>{
 for(const options of [{sender:{id:'webpage'}},{sender:{frameId:2,url:'https://ads.example.test/'}},{sender:{documentId:undefined}},{sender:{url:'https://evil.example.test/'}},{fields:false}]){
  const f=fixture(options);await f.run();expect(f.calls.filter(c=>c[0]==='fetch')).toHaveLength(0);
 }
});
test('mybillbook: a login panel framed from the same site fills like the page',async()=>{
 const f=fixture({sender:{frameId:2,documentId:'login-frame',url:'https://blinkit.com/login'}});await f.run();
 expect(f.calls.filter(c=>c[0]==='fetch'&&c[1].endsWith('/v1/claim'))).toHaveLength(1);
 expect(f.calls.filter(c=>c[0]==='script')[1][2]).toEqual({tabId:1,documentIds:['login-frame']});

 const sub=fixture({sender:{frameId:2,documentId:'login-frame',url:'https://accounts.blinkit.com/login'}});await sub.run();
 expect(sub.calls.filter(c=>c[0]==='fetch'&&c[1].endsWith('/v1/claim'))).toHaveLength(1);
 expect(['https://login.mybillbook.in','https://www.example.co.in','https://ads.example.test'].map(siteOf)).toEqual(['mybillbook.in','example.co.in','example.test']);
});
test('ambiguous SMS never triggers a claim',async()=>{const f=fixture({items:[item(),item('two')]});await f.run();expect(f.calls.filter(c=>c[0]==='fetch'&&c[1].endsWith('/v1/claim'))).toHaveLength(0);});
test('navigation, disconnect or an expired claim prevents the code write',async()=>{
 for(const options of [{navigate:true},{disconnect:true},{claim:{expires_at:'not-a-date'}},{claim:{expires_at:new Date(now-1).toISOString()}}]){
  const f=fixture(options);await f.run();expect(f.calls.filter(c=>c[0]==='script')).toHaveLength(1);expect(f.session.automaticFillStatus?.status).not.toBe('filled');
 }
});

test('automatic fill waits on the bridge, presses Verify by default, and shows a code-free savings toast',async()=>{
 const f=fixture();await f.run();
 expect(f.calls.find(c=>c[0]==='fetch')[2].wait_seconds).toBe(20);
 const scripts=f.calls.filter(c=>c[0]==='script');
 expect(scripts[1][1][2]).toMatchObject({submit:true});
 expect(scripts.at(-1)[1][1]).toBe('OTP Bridge saved you ~20s on blinkit.com');
 expect(f.state.savings).toMatchObject({fills:1,seconds:20});
 expect(JSON.stringify(scripts.at(-1))+JSON.stringify(f.state.savings)).not.toContain('1357');
 expect(f.calls.filter(c=>c[0]==='notification')).toHaveLength(0);
 const off=fixture({settings:{autoSubmitLogin:false}});await off.run();
 expect(off.calls.filter(c=>c[0]==='script')[1][1][2]).toMatchObject({submit:false});
});
test('saved time reads like a person would say it',()=>{
 expect(formatSaved(20)).toBe('20s');expect(formatSaved(600)).toBe('10 min');expect(formatSaved(4320)).toBe('1h 12m');
});

test('one global setting derives the real website brand, including private suffixes and country domains',()=>{
 const settings={autoFillEverywhere:true};
 for(const [origin,service] of [['https://accounts.google.com','google'],['https://amazon.co.in','amazon'],['https://auth.team.github.io','team'],['https://login.blinkit.com','blinkit']])expect(automaticRule(origin,settings)?.service).toBe(service);
 expect(automaticRule('https://google.com.evil.net',settings)?.service).toBe('evil');
 expect(automaticRule('https://127.0.0.1',settings)).toBeNull();
 expect(automaticRule('https://blinkit.com',{...settings,autoFillSites:{'https://blinkit.com':false}})).toBeNull();
});
test('global matching handles SMS and email without per-site setup, refusing other brands and multiple accounts',async()=>{
 for(const channel of ['sms','email']){
  const f=fixture({settings:{autoFillEverywhere:true,autoFillSites:{}},items:[{...item(),channel,account:channel==='email'?'owner@example.test':null,service_hint:'blinkit'}],claim:{account:channel==='email'?'owner@example.test':null}});await f.run();expect(f.session.automaticFillStatus.status).toBe('filled');
 }
 const rule=automaticRule('https://blinkit.com',{autoFillEverywhere:true});
 expect(automaticCandidate([{...item(),service_hint:'notblinkit'}],rule,since)).toBeNull();
 expect(automaticCandidate([{...item(),preview:'Blinkit login code [redacted]'}],rule,since)?.id).toBe('sms');
 expect(automaticCandidate([{...item(),preview:'notblinkit login code [redacted]'}],rule,since)).toBeNull();
 expect(automaticCandidate(['one','two'].map(account=>({...item(account),channel:'email',account,service_hint:'blinkit'})),rule,since)).toBeNull();
});
test('global mode cannot claim on a disabled site or a page without clear login fields',async()=>{
 for(const options of [{settings:{autoFillEverywhere:true,autoFillSites:{'https://blinkit.com':false}}},{settings:{autoFillEverywhere:true,autoFillSites:{}},fields:false},{settings:{autoFillEverywhere:true,autoFillSites:{}},sitePermission:false}]){const f=fixture(options);await f.run();expect(f.calls.filter(c=>c[0]==='fetch')).toHaveLength(0);}
});

test('saved payment automation accepts one issuer-matched payment code and rechecks the mode',async()=>{
 const paymentItem={...item(),service_hint:'merchant',preview:'Blinkit payment verification code [redacted]'};
 const f=fixture({settings:{autoFillEverywhere:true,autoFillSites:{},paymentAutomation:'submit'},payment:true,items:[paymentItem]});await f.run();
 expect(f.session.automaticFillStatus.status).toBe('filled');
 expect(f.calls.filter(c=>c[0]==='script')[1][1][2]).toEqual({payments:'submit',expectedPayment:true,submit:true});
 const global=automaticRule('https://blinkit.com',{autoFillEverywhere:true});
 expect(automaticCandidate([paymentItem],{...global,payment:true},since)).toBeNull();
 expect(automaticCandidate([paymentItem],{...global,payment:true,payments:'submit'},since)?.id).toBe('sms');
 // Bank texts hide the merchant in the preview; the bridge already matched it in the full message and checks again on claim.
 expect(automaticCandidate([{...paymentItem,preview:'verification code to authorize a purchase at [redacted]'}],{...global,payment:true,payments:'submit'},since)?.id).toBe('sms');
 expect(f.calls.find(c=>c[0]==='fetch'&&c[1].endsWith('/v1/claim'))[2].service).toBe('blinkit');
});

test('Amex SafeKey: the code box in the bank frame gets the code the bank sent by both SMS and email',async()=>{
 const sms={...item('sms'),preview:'verification code to authorize a purchase of INR [redacted] at [redacted]'};
 const mail={...sms,id:'mail',channel:'email',account:'owner@example.test'};
 const card={settings:{autoFillEverywhere:true,autoFillSites:{},paymentAutomation:'submit'},payment:true,items:[sms,mail],sender:{frameId:3,documentId:'bank-frame',url:'https://acs.bank.example.test/challenge'}};
 const f=fixture(card);await f.run();
 expect(f.calls.filter(c=>c[0]==='fetch')[1][2].service).toBe('blinkit');
 expect(f.calls.filter(c=>c[0]==='fetch'&&c[1].endsWith('/v1/claim')).map(c=>c[2].id)).toEqual(['sms','mail']);
 const write=f.calls.filter(c=>c[0]==='script')[1];
 expect(write[2]).toEqual({tabId:1,documentIds:['bank-frame']});expect(write[1][1]).toBe('https://acs.bank.example.test');
 expect(f.session.automaticFillStatus.status).toBe('filled');
 // Different codes in the two messages: nothing is guessed.
 const differ=fixture({...card,codes:{mail:'2468'}});await differ.run();
 expect(differ.calls.filter(c=>c[0]==='script')).toHaveLength(1);
 // A login box (not a card check) inside someone else's frame stays manual.
 const login=fixture({...card,payment:false});await login.run();
 expect(login.calls.filter(c=>c[0]==='fetch')).toHaveLength(0);
 // Payment mode left on "Keep manual": nothing is claimed.
 expect(automaticCandidate([sms,mail],{...automaticRule('https://blinkit.com',{autoFillEverywhere:true}),payment:true},since)).toBeNull();
});

test('a box that asks for the phone code gets the SMS, even when an email code arrived first',async()=>{
 const mail={...item('mail'),channel:'email',account:'owner@example.test',service_hint:'blinkit'},sms={...item('sms'),service_hint:'blinkit'};
 const settings={autoFillEverywhere:true,autoFillSites:{}};
 const phone=fixture({settings,channel:'sms',items:[mail,sms]});await phone.run();
 expect(phone.calls.find(c=>c[0]==='fetch')[2].channel).toBe('sms');
 expect(phone.calls.find(c=>c[0]==='fetch'&&c[1].endsWith('/v1/claim'))[2].id).toBe('sms');
 const unclear=fixture({settings,items:[mail,sms]});await unclear.run();
 expect(unclear.calls.filter(c=>c[0]==='fetch'&&c[1].endsWith('/v1/claim'))).toHaveLength(0);
});

test('code-field focus keeps the original request time; resend starts a fresh boundary',()=>{
 let clock=1000,check:any;
 const handlers:any={},messages:any[]=[];
 const document={visibilityState:'visible',querySelector:()=>({}),addEventListener:(name:string,fn:any)=>{handlers[name]=fn;}};
 const chrome={runtime:{sendMessage:(message:any)=>{messages.push(message);return Promise.resolve();}}};
 const source=readFileSync(new URL('./automatic-page.js',import.meta.url),'utf8');
 new Function('document','window','chrome','setInterval','Date',source)(document,{},chrome,(fn:any)=>{check=fn;},{now:()=>clock});
 const click=(codeField:boolean)=>handlers.click({isTrusted:true,target:{closest:()=>codeField?{matches:()=>true}:null}});
 clock=2000;click(false);check();expect(messages.at(-1).requestAt).toBe(2000);
 clock=3000;click(true);check();expect(messages.at(-1).requestAt).toBe(2000);
 clock=4000;handlers.keydown({isTrusted:true,key:'Enter',target:{closest:()=>({matches:()=>true})}});check();expect(messages.at(-1).requestAt).toBe(2000);
 clock=5000;click(false);check();expect(messages.at(-1).requestAt).toBe(5000);
});

test('no code names the site: one fresh code gets a chip, fills on its 3-second countdown and presses Verify',async()=>{
 const global={settings:{autoFillEverywhere:true,autoFillSites:{}},items:[{...item(),preview:'Your login code is [redacted]'}]};
 const f=fixture({...global,chip:'fill'});await f.run();
 const chip=f.calls.find(c=>c[3]==='showCodeChip');
 expect(chip[1][1]).toBe('Code from a text message');expect(chip[1][3]).toBe(true);
 const claim=f.calls.find(c=>c[0]==='fetch'&&c[1].endsWith('/v1/claim'))[2];
 expect(claim).toEqual({id:'sms'});
 expect(f.calls.filter(c=>c[0]==='script').find(c=>c[1][0]==='1357')[1][2]).toMatchObject({submit:true});
 expect(f.session.automaticFillStatus.status).toBe('filled');
 // Cancel: nothing is claimed, and the chip does not come back for this login.
 const no=fixture({...global,chip:'cancel'});await no.run();await no.run();
 expect(no.calls.filter(c=>c[0]==='fetch'&&c[1].endsWith('/v1/claim'))).toHaveLength(0);
 expect(no.calls.filter(c=>c[3]==='showCodeChip')).toHaveLength(1);
});
test('the chip waits for a click when the code names another company, and never offers payment, recovery or one of two codes',()=>{
 const rule={service:'blinkit',channel:null};
 expect(offerCandidate([{...item(),service_hint:'icici'}],rule,since)).toMatchObject({label:'Code from Icici',countdown:false});
 expect(offerCandidate([item(),item('two')],rule,since)).toBeNull();
 for(const preview of ['OTP for payment of INR 500','Code to reset password','Debit card OTP'])expect(offerCandidate([{...item(),preview}],rule,since)).toBeNull();
 expect(offerCandidate([{...item(),status:'claimed'}],rule,since)).toBeNull();
 expect(offerCandidate([{...item(),channel:'email',account:null}],rule,since)).toBeNull();
 expect(offerCandidate([item()],rule,now+1)).toBeNull();
});
test('a payment page never gets a chip',async()=>{
 const f=fixture({settings:{autoFillEverywhere:true,autoFillSites:{},paymentAutomation:'fill'},payment:true,chip:'fill',items:[{...item(),preview:'Your code is [redacted]'}]});await f.run();
 expect(f.calls.filter(c=>c[3]==='showCodeChip')).toHaveLength(0);
});

test('box the rules miss: the chip asks you to click it, fills it, and remembers it for this site',async()=>{
 const everywhere={autoFillEverywhere:true,autoFillSites:{}},named=[{...item(),service_hint:'blinkit'}];
 const f=fixture({pick:true,chip:'fill',remember:'|Enter OTP|',settings:everywhere,items:named});await f.run();
 const chip=f.calls.find(c=>c[3]==='showCodeChip');expect(chip[1][4]).toBe(true);expect(chip[1][3]).toBe(false);
 expect(f.calls.filter(c=>c[0]==='fetch'&&c[1].endsWith('/v1/claim'))[0][2]).toEqual({id:'sms',service:'blinkit'});
 const fill=f.calls.filter(c=>c[3]==='fillLoginCode')[1];expect(fill[1][2]).toMatchObject({picked:true,submit:true});
 expect(f.state.pickedBoxes).toEqual({'https://blinkit.com':'|Enter OTP|'});
 // Next login on this site: the probe is told which box you picked.
 const next=fixture({settings:{...everywhere,pickedBoxes:f.state.pickedBoxes},items:named});await next.run();
 expect(next.calls.find(c=>c[3]==='fillLoginCode')[1][2]).toEqual({payments:null,remember:'|Enter OTP|'});
});
test('box the rules miss: no chip for a code that does not name the site, and Cancel claims nothing',async()=>{
 const unnamed=fixture({pick:true,chip:'fill',settings:{autoFillEverywhere:true,autoFillSites:{}},items:[{...item(),service_hint:null,preview:'Your code is [redacted]'}]});await unnamed.run();
 expect(unnamed.calls.filter(c=>c[3]==='showCodeChip')).toHaveLength(0);
 expect(unnamed.calls.filter(c=>c[0]==='fetch'&&c[1].endsWith('/v1/claim'))).toHaveLength(0);
 const cancel=fixture({pick:true,chip:'cancel',settings:{autoFillEverywhere:true,autoFillSites:{}},items:[{...item(),service_hint:'blinkit'}]});await cancel.run();
 expect(cancel.calls.filter(c=>c[0]==='fetch'&&c[1].endsWith('/v1/claim'))).toHaveLength(0);
});

test('box the rules miss: the on-device AI suggestion puts the chip under that box, and Fill & go fills it',async()=>{
 const f=fixture({pick:true,chip:'fill',suggest:{top:300,left:40},settings:{autoFillEverywhere:true,autoFillSites:{}},items:[{...item(),service_hint:'blinkit'}]});await f.run();
 expect(f.calls.filter(c=>c[3]==='suggestCodeBox')).toHaveLength(1);
 const chip=f.calls.find(c=>c[3]==='showCodeChip');expect(chip[1][0]).toEqual({top:300,left:40});expect(chip[1][5]).toBe(true);
 expect(f.calls.filter(c=>c[3]==='fillLoginCode')[1][1][2]).toMatchObject({picked:true});
 // No AI on this computer: the plain click-the-box chip.
 const plain=fixture({pick:true,chip:'cancel',settings:{autoFillEverywhere:true,autoFillSites:{}},items:[{...item(),service_hint:'blinkit'}]});await plain.run();
 expect(plain.calls.find(c=>c[3]==='showCodeChip')[1][5]).toBe(false);
 // Boxes the rules recognise never wake the AI.
 const normal=fixture();await normal.run();expect(normal.calls.filter(c=>c[3]==='suggestCodeBox')).toHaveLength(0);
});
