export class UserMessage extends Error {}
export async function connectionStore() {
  await chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
  return chrome.storage.local;
}
export function bridgeOrigin(value) {
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1'].includes(url.hostname)))) throw new UserMessage('Use an HTTPS bridge address, without a path.');
  return url.origin;
}
// A private ChatGPT Site needs its own key first; other hosts never get one.
export const bridgeHeaders = connection => ({'content-type':'application/json',authorization:'Bearer '+connection.token,
  ...(connection.siteToken?{'OAI-Sites-Authorization':'Bearer '+connection.siteToken}:{})});

export function safeLink(claim, item, targetOrigin) {
  if (claim.secret_type !== 'link' || typeof claim.link !== 'string') throw new UserMessage('This is not a sign-in link.');
  const url=new URL(claim.link);
  if (url.protocol !== 'https:' || url.username || url.password || url.origin !== item.link_origin || url.origin !== targetOrigin) throw new UserMessage('The link belongs to another website. Open that login page and start again.');
  return claim.link;
}

// This exact self-contained function runs only inside the explicitly selected tab.
export function fillLoginCode(code, expectedOrigin, automatic = false) {
  if (location.origin !== expectedOrigin) return {ok:false,reason:'The page changed. Start this login again.'};
  if (code !== null && (typeof code !== 'string' || !/^[A-Z0-9-]{4,19}$/i.test(code))) return {ok:false,reason:'Unsupported code format. Use Copy code.'};
  const paymentMode=automatic?.payments;
  // Card checks (3-D Secure) say "You are paying WISPR the amount of ...", so "paying" counts too.
  // A merchant's own login page says "Merchant", so only words about paying count.
  const paymentWords=/payment|paying|transaction|purchase|withdraw|bank transfer/i;
  // Menus and footers ("Payments", "100% secure transactions") say nothing about the code box.
  let context=document.body.innerText;
  for(const el of document.querySelectorAll('nav,footer,[role="navigation"],[role="contentinfo"]'))context=context.replace(el.innerText,'');
  let payment=paymentWords.test(context);
  // A box is "named" for a code by its name, id, placeholder, aria-label or label. Split smsCode / login_code into words.
  const words=input=>[input.name,input.id,input.placeholder,input.getAttribute('aria-label'),...[...(input.labels||[])].map(l=>l.innerText)].join(' ').replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[_.-]/g,' ');
  // "Promo code", "PIN code" (postal) and "referral code" are not login codes.
  const codeWords='otp|one.?time|verif|passcode|security.?code|two factor|\\b(?:2fa|mfa)\\b|ओटीपी|(?<!(?:promo|coupon|referral|invite|discount|gift|zip|postal|pin|country|area|voucher|bar)\\s?)\\bcode\\b';
  const visible = input => !input.disabled && !input.readOnly && ['text','tel','number',...(paymentMode&&payment?['password']:[])].includes(input.type) && input.getClientRects().length && input.getBoundingClientRect().right>0 && getComputedStyle(input).visibility !== 'hidden';
  // Card issuers call the code a "One-Time Password", and the box just says "Please enter password".
  // The box you picked on this site before ("Enter OTP" with no name the rules know) counts as named.
  const key=input=>[input.name,input.placeholder,input.getAttribute('aria-label'),...[...(input.labels||[])].map(l=>l.innerText)].join('|');
  const marked = input => input.autocomplete === 'one-time-code' || !!automatic?.remember&&key(input)===automatic.remember || new RegExp(codeWords+(paymentMode&&payment&&/one.?time password/i.test(context)?'|password':''),'i').test(words(input));
  // Web components keep their boxes inside a shadow root.
  const allInputs=root=>[...root.querySelectorAll('input'),...[...root.querySelectorAll('*')].filter(el=>el.shadowRoot).flatMap(el=>allInputs(el.shadowRoot))];
  const inputs = allInputs(document).filter(visible);
  // The nearest block around a box that has words in it, like "Enter the OTP sent to +91 98…".
  const around=input=>{let node=input.parentElement;for(let depth=0;node&&depth<5&&(node.innerText||'').trim().length<15;depth++)node=node.parentElement;return node;};
  // An unnamed box still counts when it is the only box under words that ask for a code.
  const described=input=>{const node=around(input);return !!node&&new RegExp(codeWords,'i').test(node.innerText)&&inputs.filter(i=>node.contains(i)).length===1;};
  // Split boxes: one character each, or narrow boxes that sites wire up with script and no maxlength.
  const cells=inputs.filter(i=>i.maxLength===1||i.getBoundingClientRect().width<=60);
  // They count only when one of them is named for a code, or the words around them ask for one ("Set your PIN" does not).
  const group=cells.length>=4&&cells.length<=10&&cells.every(i=>i.form===cells[0].form)&&(cells.some(marked)||new RegExp(codeWords,'i').test(around(cells[0])?.innerText||''))?cells:[];
  const active = document.activeElement;
  const singles = inputs.filter(i => !group.includes(i) && (marked(i)||described(i)));
  // Codes like "482-916" go into six boxes, or a six-long box, without the dash.
  const bare=code?.replace(/[-\s]/g,'');
  let targets=[];
  // You clicked this box from the chip: fill exactly it.
  const picked=automatic?.picked&&globalThis.__otpBridgePicked;
  if (automatic?.picked) targets=picked&&inputs.includes(picked)?[picked]:[];
  else if (singles.includes(active)) targets=[active];
  else if (singles.length === 1) targets=singles;
  else if (!singles.length && (code === null || group.length === bare.length)) targets=group;
  const challenge=/log[ -]?in|sign[ -]?in|\botp\b|one.?time|verif|authenticat|two.?(?:step|factor)|\b2fa\b|passcode|ओटीपी|\bcode\b[\s\S]{0,80}\bsent\b|\bsent\b[\s\S]{0,60}\bcode\b|\bwe (?:emailed|texted)\b|\benter\b[^\n]{0,80}\bcode\b/i;
  if (!targets.length) {
    // No box we recognise, but the page asks for a code: the chip can ask you to click the box.
    const pick=code===null&&!!automatic&&inputs.length>0&&new RegExp(codeWords,'i').test(context)&&!payment&&!/reset.*password|password.*reset|recover.*account|withdraw|bank transfer/i.test(context);
    // Boxes the on-device AI may suggest from: empty, and not named for something else.
    if(pick)globalThis.__otpBridgeCandidates=inputs.filter(i=>!i.value&&!/promo|coupon|referral|voucher|gift|discount|pin ?code|pincode|zip|postal|e-?mail|search|name|address|city|phone|mobile|order/i.test(words(i)+' '+key(i)));
    return {ok:false,pick,reason:'Choose one clear code field on the page, or use Copy code.'};
  }
  const loginPage=/log[ -]?in|sign[ -]?in/i.test(document.title)||/(?:^|\/)(?:auth|login|signin)(?:\/|$)/i.test(location.pathname);
  const formContext=(loginPage?targets[0].closest('[role="dialog"],dialog'):null)?.innerText||targets[0].form?.innerText||'';
  if(challenge.test(formContext)||paymentWords.test(formContext))context=formContext;
  payment=paymentWords.test(context);
  if(automatic&&automatic.expectedPayment!==undefined&&automatic.expectedPayment!==payment)return {ok:false,reason:'The verification context changed.'};
  if (code === null || automatic) {
    if (/reset.*password|password.*reset|recover.*account|withdraw|bank transfer/i.test(context) || (payment ? !paymentMode : !challenge.test(context))) return {ok:false,reason:'Use manual fill for this verification.'};
    if(targets.some(input=>input.value))return {ok:false,reason:'The code field already has a value.'};
    if(code === null){
      // Which code does this box want? Read the words right around it. Pages that verify both email and phone say so here.
      const near=around(targets[0])?.innerText||'';
      const email=/e-?mail|inbox|@[a-z0-9-]+\./i.test(near),phone=/phone|mobile|\bsms\b|\+\d{2}|number/i.test(near);
      // Where the box sits on the page, so a one-click chip can appear right under it.
      const r=targets.at(-1).getBoundingClientRect(),first=targets[0].getBoundingClientRect();
      return {ok:true,fields:targets.length,payment,channel:email&&!phone?'email':phone&&!email?'sms':null,box:{top:r.bottom+scrollY,left:first.left+scrollX}};
    }
  }
  const value=targets.length>1||targets[0].type==='number'||targets[0].maxLength>0&&targets[0].maxLength<code.length?bare:code;
  if (targets.some(input => input.type === 'number' && !/^\d+$/.test(value))) return {ok:false,reason:'This field expects digits. Use Copy code.'};
  if (targets.length === 1 && targets[0].maxLength > 0 && targets[0].maxLength < value.length) return {ok:false,reason:'The code does not fit this field. Use Copy code.'};
  const usable=button=>!button.disabled&&button.getClientRects().length&&getComputedStyle(button).visibility!=='hidden';
  // An arrow-only button is named by its aria-label.
  const label=button=>{const text=(button.innerText||button.value||'').trim().replace(/\s+/g,' ');return /[a-z]/i.test(text)?text:(button.getAttribute('aria-label')||button.title||'').trim();};
  let submitButton;
  if(automatic&&payment&&paymentMode==='submit'){
    // Exactly one clear go-ahead button in the code's form (or the bank's own page, which often has no form).
    // It may still be greyed out: most banks turn Continue on only once the code is typed.
    const form=targets[0].form,scope=form||targets[0].closest('dialog,[role="dialog"],[aria-modal="true"]')||document;
    if(form&&!targets.every(input=>input.form===form))return {ok:false,reason:'Payment form is unclear.'};
    const shown=button=>button.getClientRects().length&&getComputedStyle(button).visibility!=='hidden';
    const buttons=[...scope.querySelectorAll('button,input[type="submit"]')].filter(button=>shown(button)&&/^(submit|verify|confirm|continue|proceed|pay(?: now)?)$/i.test(label(button)));
    if(buttons.length!==1)return {ok:false,reason:'Payment confirmation button is unclear.'};
    submitButton=buttons[0];
  }
  const setValue=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
  // Type it like a person: focus the box, key down, value, key up. Split-box widgets write to the box that has focus,
  // and older sites only read the code on key up.
  targets.forEach((input,index) => {
    const text=targets.length === 1 ? value : value[index],key=type=>input.dispatchEvent(new KeyboardEvent(type,{key:text.at(-1),bubbles:true}));
    input.focus();key('keydown');
    setValue.call(input,text);
    input.dispatchEvent(new Event('input',{bubbles:true}));key('keyup');input.dispatchEvent(new Event('change',{bubbles:true}));
  });
  targets.at(-1).focus();
  if(payment&&submitButton){
    const page=location.href,started=Date.now();
    const press=()=>{
      if(location.href!==page||!submitButton.isConnected||!targets.every(input=>input.isConnected&&input.value))return;
      if(usable(submitButton))return submitButton.click();
      if(Date.now()-started<2000)setTimeout(press,150);
    };
    if(usable(submitButton))submitButton.click();else setTimeout(press,150);
  }
  let pressing=null;
  if(automatic?.submit&&!payment){
    // Works the same on any site. Read the page top to bottom, like a person:
    // press the first go-ahead button that comes AFTER the code box, with no other field in between.
    // A Login button above the box (or behind a popup) is never in reach. Resend, send, close, back and help are skipped.
    // Decide after the code is in, and keep checking briefly: many sites keep Confirm greyed out until then.
    const go=/^(?:submit|verify|confirm|continue|next|proceed|done|authenticate|validate|log ?in|sign ?in)\b/i;
    // Judge the button by how it starts: "Verify and get started" is fine, "Get a new code" is not.
    const avoid=/^(?:re-?send|send|get|request|change|edit|back|cancel|close|help|forgot)\b|resend|with (?:google|apple|facebook|microsoft)/i;
    const shown=el=>el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden';
    // Many sites draw Verify as a link or a styled div. Take the innermost one, not its wrapper.
    const clickable='button,[role="button"],input[type="submit"],input[type="button"],a,[class*="btn" i],[class*="button" i]';
    const findButton=()=>{
      const box=targets[0].closest('dialog,[role="dialog"],[aria-modal="true"]')||document;
      const items=[...box.querySelectorAll('input,textarea,select,'+clickable)];
      // A box inside a web component is not in this list; without a place to start, press nothing.
      if(!items.includes(targets.at(-1)))return {state:'none'};
      for(const el of items.slice(items.indexOf(targets.at(-1))+1)){
        if(!shown(el)||targets.includes(el))continue;
        const isButton=el.matches(clickable);
        if(!isButton){if(!['hidden','checkbox','radio'].includes(el.type))return {state:'none'};continue;}
        if(el.querySelector(clickable))continue;
        const text=label(el);
        if(text.length>30||avoid.test(text)||!go.test(text))continue;
        return {state:el.disabled||el.getAttribute('aria-disabled')==='true'?'waiting':'ready',button:el};
      }
      return {state:'none'};
    };
    const first=findButton();
    if(first.button){
      pressing=label(first.button);
      const page=location.href,started=Date.now();
      // Short pause first: sites that submit on the last digit get to go first.
      const attempt=()=>{
        if(location.href!==page||!targets.every(input=>input.isConnected&&input.value))return;
        const now=findButton();
        if(now.state==='ready')return now.button.click();
        // Some sites check the code with their server before turning Verify on.
        if(now.state==='waiting'&&Date.now()-started<5000)setTimeout(attempt,150);
      };
      setTimeout(attempt,600);
    }
  }
  return {ok:true,fields:targets.length,submit:pressing,...(picked&&/[a-z]/i.test(key(picked))?{remember:key(picked)}:{})};
}
