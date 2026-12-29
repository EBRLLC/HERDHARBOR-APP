import assert from "node:assert/strict";
import { readFileSync,writeFileSync,mkdtempSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { dumpChromiumFixture } from "./lib/chromium-fixture.mjs";
const dir=fileURLToPath(new URL("../",import.meta.url));
const read=p=>readFileSync(join(dir,p),"utf8");
const cloud=read("herdharbor-cloud.js"),app=read("herdharbor-app-runtime.js"),index=read("index.html");
const slice=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i);assert.ok(i>=0&&j>i);return s.slice(i,j);};
const auth=slice(cloud,"  function buildAuthRoot()","  let authOnlyRecoveryOwner");
const onboarding=slice(app,"  function handleOnboarding(event)","  function observeExternalRoute(");
const form=slice(index,'<form id="onboarding-form"','    </div>\n  </section>');
const js=`
let session=null,recoveryMode=false,ready=false,throwSignup=false,signupCount=0,resendCount=0,signupArgs=null,signInError=null,wait=null,release=null,mode="";
const ensureStyles=()=>{},buildAccountControls=()=>{},startFreshAuthOnlyWorkspace=async()=>{},refreshAuthenticatedAccountData=async()=>{};
const SUPABASE_URL="https://example.invalid", SUPABASE_PUBLISHABLE_KEY="synthetic";
let handoffs=0,signInAttempts=0,timedOutResponse,linger=false;
window.HerdHarborAuthResilience={watchdogMs:50};
window.fetch=(url,options)=>{
 const body=JSON.parse(options.body);
 if(url!==SUPABASE_URL+"/auth/v1/token?grant_type=password"||options.method!=="POST"||
    options.headers.apikey!==SUPABASE_PUBLISHABLE_KEY||typeof body.email!=="string"||
    typeof body.password!=="string"||!(options.signal instanceof AbortSignal)||options.redirect!=="error")throw Error("Invalid one-client password exchange");
 signInAttempts++;
 if(linger)return new Promise(resolve=>{timedOutResponse=(response)=>{
  if(!options.signal.aborted)throw Error("Expired credential request was not aborted");
  resolve(response);
 };});
 return Promise.resolve(signInError
  ? {ok:false,status:400,json:async()=>signInError}
  : {ok:true,status:200,json:async()=>({access_token:"current",refresh_token:"current"})});
};
const client={rpc:async name=>{if(name!=="herdharbor_signup_plan_ready")throw Error("Wrong plan readiness RPC");if(wait)await wait;return {data:ready,error:null};},auth:{
 signUp:async args=>{signupCount++;signupArgs=args;if(throwSignup)throw Error("network");return {data:{session:null},error:null};},
 setSession:async tokens=>{if(tokens.access_token!=="current")throw Error("Stale credentials reached persistent session");handoffs++;return {error:null};},
 resend:async args=>{if(args.type!=="signup")throw Error("wrong type");resendCount++;return {error:null};},
 resetPasswordForEmail:async()=>({error:null}),updateUser:async()=>({error:null}),signOut:async()=>({error:null})
}};
let state={profile:null,animals:[],activity:[]},saveOK=false,shown=0,writes=0;
const toast=()=>{},uid=()=>"activity-1",showApp=()=>shown++;
window.HerdHarborApp={commitState(next){writes++;if(!saveOK)return false;state=next;return true;}};
${auth}
${onboarding}
const get=id=>document.getElementById(id),check=(ok,message)=>{if(!ok)throw Error(message);};
const tick=()=>new Promise(r=>setTimeout(r,0));
(async()=>{
 const result=get("signup-result");
 try{
  showAuth("signup");get("hh-signup-email").value="breeder@example.invalid";
  const pass=()=>{get("hh-signup-password").value="TestPassword123";get("hh-signup-confirm").value="TestPassword123";};
  const submit=id=>get(id).dispatchEvent(new Event("submit",{cancelable:true}));
  pass();get("hh-signup-confirm").value="mismatch";submit("hh-signup-form");await tick();
  check(signupCount===0&&/do not match/.test(get("hh-auth-message").textContent),"password mismatch");
  pass();submit("hh-signup-form");await tick();check(signupCount===0&&!get("hh-signup-tab").disabled,"missing readiness blocks signup and releases controls");
  ready=true;throwSignup=true;pass();submit("hh-signup-form");await tick();
  check(signupCount===1&&!get("hh-signup-tab").disabled&&/could not be confirmed/.test(get("hh-auth-message").textContent),"thrown request recovery");
  throwSignup=false;wait=new Promise(r=>release=r);pass();submit("hh-signup-form");submit("hh-signup-form");get("hh-signin-tab").click();
  check(get("hh-signup-tab").disabled,"submission lock");release();await tick();wait=null;
  check(signupCount===2,"duplicate submission prevention");
  check(signupArgs.options.data.hh_normalized_signup_client==="record-cas-v1","normalized compatibility");
  check(signupArgs.options.data.hh_signup_plan==="free","signup without a selected plan defaults to Free");
  check(get("hh-signin-email").value==="breeder@example.invalid"&&get("hh-signup-form").hidden,"confirmation returns to prefilled signin");
  check(get("hh-signup-password").value===""&&get("hh-signup-confirm").value==="","password cleanup");
  check(!/Account created/.test(get("hh-auth-message").textContent),"confirmation message avoids falsely confirming creation");
  get("hh-resend-confirmation").click();await tick();check(resendCount===0,"confirmation cooldown");
  signInError={code:"email_not_confirmed"};get("hh-signin-password").value="old";submit("hh-signin-form");await tick();
  check(/Confirm your email/.test(get("hh-auth-message").textContent),"unconfirmed account has recovery instructions");
  signInError=null;linger=true;submit("hh-signin-form");submit("hh-signin-form");await tick();
  check(signInAttempts===2&&get("hh-signup-tab").disabled,"one request per current attempt");
  await new Promise(r=>setTimeout(r,75));
  check(!get("hh-signup-tab").disabled&&/taking too long/.test(get("hh-auth-message").textContent),"timeout clears the sign-in lock");
  linger=false;submit("hh-signin-form");await tick();
  check(signInAttempts===3&&handoffs===1,"retry reaches auth and transfers only the current session");
  timedOutResponse({ok:true,status:200,json:async()=>({access_token:"stale",refresh_token:"stale"})});await tick();
  check(handoffs===1&&!get("hh-signup-tab").disabled,"late result does not replace the session");
  // Rebind after fresh page-equivalent session so cooldown can be tested without time manipulation.
  get("hh-auth-root").remove();showAuth("signin");get("hh-signin-email").value="breeder@example.invalid";
  get("hh-resend-confirmation").click();await tick();get("hh-resend-confirmation").click();await tick();
  check(resendCount===1&&!get("hh-signin-tab").disabled,"resend and throttle");
  showAuth("signup");get("hh-signup-email").value="junior@example.invalid";
  const junior=document.createElement("input");
  junior.type="radio";junior.name="smoke-plan";junior.value="junior";junior.checked=true;
  junior.setAttribute("data-hh-signup-plan","");get("hh-signup-form").append(junior);
  pass();submit("hh-signup-form");await tick();
  check(signupCount===3&&signupArgs.options.data.hh_signup_plan==="junior","explicit Junior is sent to Auth");
  const f=get("onboarding-form"),submitSetup=()=>handleOnboarding({preventDefault(){},currentTarget:f});
  session={user:{id:"synthetic",email:"breeder@example.invalid"}};unlockApp();
  check(f.elements.email.value==="breeder@example.invalid","verified email prefill on unlock");
  f.elements.operationName.value="  ";f.elements.ownerName.value="Breeder";check(submitSetup()===false&&writes===0,"blank operation rejected");
  f.elements.operationName.value="Test Farm";
  check(submitSetup()===false&&state.profile===null&&shown===0,"failed local profile storage remains onboarding");
  saveOK=true;check(submitSetup()===true&&state.profile.operationName==="Test Farm"&&shown===1,"successful profile commit");
  check(submitSetup()===false&&writes===2,"double setup cannot overwrite profile");
  result.dataset.status="pass";result.textContent="Signup validation, Free default, explicit Junior, fail-closed provisioning, duplicate request lock, network recovery, timeout retry, stale-session rejection, confirmation resend, email prefill, and durable onboarding passed.";
 }catch(e){result.dataset.status="fail";result.textContent=e.stack||String(e);}
})();
`;
const temp=mkdtempSync(join(tmpdir(),"hh-signup-"));
try{
 const fixture=join(temp,"signup.html");
 writeFileSync(fixture,'<!doctype html><meta charset="utf-8"><output id="signup-result" data-status="pending"></output>'+form+'<script>'+js.replaceAll("</script","<\\/script")+'</script>');
 const {html:dom,browser:binary}=dumpChromiumFixture(fixture,{maxBytes:5*1024*1024});
 const result=dom.match(/<output[^>]*id="signup-result"[^>]*>[\s\S]*?<\/output>/)?.[0]||"";
 assert.match(result,/data-status="pass"/,"Signup browser regression failed: "+result.slice(0,1200));
 console.log("Actual Chromium signup/onboarding DOM test: PASS ("+binary+")");console.log(result.replace(/<[^>]+>/g,""));
}finally{rmSync(temp,{recursive:true,force:true});}

/* Actual profile gate with inherited app CSS, at phone and desktop widths. */
const layoutTemp=mkdtempSync(join(tmpdir(),"hh-registration-layout-"));
try{
  const fixture=join(layoutTemp,"layout.html");
  const gateModule=read("registration-safety-v1.8.1.js");
  const css=read("herdharbor-index-shell.css");
  function verifyLayout(){
    const result=document.getElementById("layout-result");
    try{
      const check=(v,m)=>{if(!v)throw Error(m)};
      const gate=document.getElementById("hh-registration-gate"),card=gate.querySelector(".hh-registration-card");
      const heading=gate.querySelector("h2"),label=gate.querySelector("label:not(.hh-registration-check)");
      const input=gate.querySelector("[data-hh-reg-first]"),date=gate.querySelector("[data-hh-reg-dob]"),select=gate.querySelector("[data-hh-reg-country]"),button=gate.querySelector("button");
      const cs=n=>getComputedStyle(n),rect=n=>n.getBoundingClientRect();
      const dark=document.documentElement.dataset.theme==="dark";
      const lum=c=>{const a=c.match(/\d+/g).slice(0,3).map(Number).map(x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4});return .2126*a[0]+.7152*a[1]+.0722*a[2]};
      const contrast=(a,b)=>{const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
      check(gate.dataset.visible==="true","gate not visible");
      check(cs(card).backgroundColor===(dark?"rgb(16, 42, 65)":"rgb(255, 255, 255)"),"wrong card theme");
      for(const n of [heading,label])check(contrast(cs(n).color,cs(card).backgroundColor)>=4.5,"label contrast");
      for(const n of [input,date,select,button]){
        check(contrast(cs(n).color,cs(n).backgroundColor)>=4.5,"control contrast");
        check(rect(n).width>0&&rect(n).left>=rect(card).left-1&&rect(n).right<=rect(card).right+1,"control overflow");
        check(rect(n).height>=44,"small touch target");
      }
      check(rect(card).right<=innerWidth+1&&rect(card).left>=-1,"card exceeds viewport");
      check(card.scrollWidth<=card.clientWidth+1,"card horizontal overflow");
      check(rect(card).height<=innerHeight+1,"card exceeds height");
      check(parseFloat(cs(input).fontSize)>=16,"input auto-zoom risk");
      const guardian=gate.querySelector("[data-hh-reg-guardian-wrap]"),usage=gate.querySelector("[data-hh-reg-usage]");
      check(cs(guardian).display==="none","hidden guardian visible");
      usage.value="guardian_for_minor";usage.dispatchEvent(new Event("change"));
      check(cs(guardian).display==="flex"&&guardian.querySelector("input").required,"guardian attestation lost");
      check(cs(gate.querySelector(".hh-registration-honeypot")).display==="none","honeypot visible");
      check(cs(gate.querySelector(".hh-registration-grid")).gridTemplateColumns.split(" ").length===(innerWidth<=620?1:2),"wrong grid");
      card.scrollTop=card.scrollHeight;
      check(rect(button).bottom<=rect(card).bottom+1,"submit unreachable");
      result.dataset.status="pass";
    }catch(e){result.dataset.status="fail";result.textContent=e.message;}
  }
  function frameHtml(theme){
    return '<!doctype html><html data-theme="'+theme+'"><meta charset="utf-8"><style>'+css+'</style><body><output id="layout-result" data-status="pending"></output><script>window.HerdHarborCloud={getSession:()=>({user:{id:"synthetic"}}),invokeFunction:async()=>({required:true,complete:false})};document.addEventListener("herdharbor:registration-profile",'+verifyLayout.toString()+',{once:true});<\/script><script>'+gateModule+'<\/script></body></html>';
  }
  const frames=[[320,568,"light"],[390,700,"dark"],[768,800,"light"],[768,800,"dark"]].map(([width,height,theme])=>({width,height,theme,html:frameHtml(theme)}));
  function host(configs){
    const results=configs.map(c=>{const frame=document.createElement("iframe");frame.style.cssText="display:block;border:0;width:"+c.width+"px;height:"+c.height+"px";frame.srcdoc=c.html;document.body.appendChild(frame);return {frame,width:c.width,theme:c.theme};});
    const timer=setInterval(()=>{
      const status=results.map(({frame,width,theme})=>{const r=frame.contentDocument?.getElementById("layout-result");return {width,theme,status:r?.dataset.status,message:r?.textContent};});
      if(status.some(r=>!r.status||r.status==="pending"))return;
      clearInterval(timer);const out=document.getElementById("registration-result");out.dataset.status=status.every(r=>r.status==="pass")?"pass":"fail";out.textContent=JSON.stringify(status);
    },50);
  }
  const hostScript="("+host.toString()+")("+JSON.stringify(frames)+");";
  writeFileSync(fixture,'<!doctype html><meta charset="utf-8"><output id="registration-result" data-status="pending"></output><script>'+hostScript.replaceAll("</script","<\\/script")+'</script>');
  const {html:dom}=dumpChromiumFixture(fixture,{virtualTimeMs:5000,maxBytes:8*1024*1024});
  const result=dom.match(/<output[^>]*id="registration-result"[^>]*>[\s\S]*?<\/output>/)?.[0]||"";
  assert.match(result,/data-status="pass"/,"Registration layout regression failed: "+result.slice(0,2000));
  console.log("Real Chromium registration gate light/dark at 320/390/768px: PASS");
}finally{rmSync(layoutTemp,{recursive:true,force:true});}


/* Exercise the actual combined signup and gate modules, not a simulated submit handler. */
const onePassTemp=mkdtempSync(join(tmpdir(),"hh-one-pass-registration-"));
try{
  const fixture=join(onePassTemp,"one-pass.html");
  function setup(){
    window.__gate={user:null,choiceCalls:[],profileCalls:[],signOuts:0,failProfile:false,failStatus:false,completed:false,profileStatusHold:null,choiceStatusHold:null};
    const g=window.__gate;
    window.HerdHarborCloud={
      getSession:()=>g.user?{user:g.user}:null,
      invokeFunction:async()=>{if(g.failStatus)throw Error("Registration check offline");if(g.profileStatusHold)return g.profileStatusHold;return {required:true,complete:g.completed};},
      invokeFunctionWithDiagnostics:async(name,body)=>{
        if(name==="registration-referral"){
          if(body.action==="status")return g.choiceStatusHold||{complete:false};
          g.choiceCalls.push(body);
          if(body.referralCode==="HH-INVALID0")throw Error("Invalid referral ID");
          return {complete:true,requestedPlan:body.requestedPlan,referredBy:body.referralCode};
        }
        if(name==="registration-profile"){
          g.profileCalls.push(body.profile);
          if(g.failProfile)throw Error("Profile service temporarily unavailable");
          g.completed=true;return {required:true,complete:true,onboardingPrefill:{ownerName:"Anne Marie",operationName:"Harbor Farm"}};
        }
        throw Error("Unexpected service");
      },
      signOutSafely:async()=>{
        g.signOuts++;g.user=null;
        document.dispatchEvent(new CustomEvent("herdharbor:auth-boundary"));
        document.dispatchEvent(new CustomEvent("herdharbor:auth-session",{detail:{signedIn:false}}));
        return true;
      }
    };
  }
  async function exercise(){
    const g=window.__gate,out=document.getElementById("one-pass-result");
    const check=(v,m)=>{if(!v)throw Error(m);};
    const tick=()=>new Promise(r=>setTimeout(r,10));
    const signIn=async(id)=>{
      g.user={id,email:id+"@example.invalid",user_metadata:{hh_signup_plan:"free"}};
      document.dispatchEvent(new CustomEvent("herdharbor:auth-session",{detail:{signedIn:true}}));
      await tick();
      return document.getElementById("hh-registration-gate-form");
    };
    try{
      const signup=document.getElementById("hh-signup-form");
      check(!signup.querySelector("[data-hh-reg-first]")&&!signup.querySelector("[data-hh-signup-plan]"),"duplicate profile or plan on signup");
      check(signup.textContent.includes("Adult account holders only"),"missing adult signup notice");
      g.failStatus=true;
      let form=await signIn("existing-offline");
      check(!form&&window.HerdHarborRegistrationSafety.canStartWorkspace()&&!window.HerdHarborRegistrationSafety.registrationVerified(),"unknown status blocked workspace or falsely verified it");
      g.failStatus=false;
      await window.HerdHarborRegistrationSafety.check();await tick();
      form=document.getElementById("hh-registration-gate-form");
      check(form&&form.querySelectorAll("[data-hh-registration-choice]").length===1,"gate missing or duplicated");
      g.failStatus=true;await window.HerdHarborRegistrationSafety.check();g.failStatus=false;
      check(!window.HerdHarborRegistrationSafety.canStartWorkspace(),"known incomplete gate bypassed by outage");
      check(form.querySelector("[data-hh-registration-signout]"),"missing sign out");
      check(!window.HerdHarborRegistrationSafety.canStartWorkspace(),"unverified workspace allowed");
      form.querySelector("[data-hh-registration-signout]").click();await tick();
      check(g.signOuts===1&&!document.getElementById("hh-registration-gate"),"safe gate sign out");
      let finishChoice;
      g.choiceStatusHold=new Promise(r=>finishChoice=r);
      localStorage.setItem("herdharbor_registration_choice_v181",JSON.stringify({createdAt:Date.now(),email:"second@example.invalid",choice:{requestedPlan:"free",referralCode:"HH-1234ABCD"}}));
      form=await signIn("second");
      check(!form.querySelector("[data-hh-reg-first]").value,"other account profile leaked");
      const set=(field,value)=>{form.querySelector("[data-hh-reg-"+field+"]").value=value;};
      for(const [k,v] of Object.entries({first:"Anne",last:"Marie",dob:"1980-05-01",phone:"123",country:"US",region:"KY",postal:"40475",organization:"Harbor Farm",usage:"adult_self"}))set(k,v);
      for(const field of ["adult","accuracy"])form.querySelector("[data-hh-reg-"+field+"]").checked=true;
      form.querySelector("[data-hh-reg-first]").dispatchEvent(new Event("input",{bubbles:true}));
      form.querySelector("[data-hh-reg-usage]").dispatchEvent(new Event("change",{bubbles:true}));
      finishChoice({complete:true,requestedPlan:"member",referredBy:null});g.choiceStatusHold=null;await tick();
      check(form.querySelector("[data-hh-signup-plan]:checked").value==="member","profile edits cancelled saved plan");
      check(form.querySelector("[data-hh-referral-input]").value==="","stale local referral was not cleared");
      form.requestSubmit();await tick();
      check(!g.choiceCalls.length&&!g.profileCalls.length,"bad phone made server changes");
      check(/phone/i.test(form.querySelector("[data-hh-registration-error]").textContent),"missing inline phone error");
      set("phone","5025550123");
      const referral=form.querySelector("[data-hh-referral-input]");
      form.querySelector("[data-hh-referral-toggle]").open=true;
      referral.value="HH-INVALID0";form.requestSubmit();await tick();
      check(g.choiceCalls.length===1&&!g.profileCalls.length,"invalid referral did not block profile");
      check(/Invalid referral ID/.test(form.querySelector("[data-hh-registration-error]").textContent),"server referral error not surfaced");
      referral.value="";form.querySelector('[data-hh-signup-plan][value="junior"]').checked=true;g.failProfile=true;
      form.requestSubmit();await tick();
      check(g.profileCalls.length===1&&form.isConnected,"failed profile lost the gate");
      check(form.querySelector("[data-hh-reg-first]").value==="Anne","retry lost entered profile");
      form.querySelector('[data-hh-signup-plan][value="member"]').checked=true;g.failProfile=false;
      let finishProfileStatus;
      g.profileStatusHold=new Promise(r=>finishProfileStatus=r);
      const oldStatus=window.HerdHarborRegistrationSafety.check();await tick();
      form.requestSubmit();form.requestSubmit();await tick();
      g.profileStatusHold=null;finishProfileStatus({required:true,complete:false});await oldStatus;await tick();
      check(window.HerdHarborRegistrationSafety.registrationVerified(),"late status invalidated completed registration");
      check(g.choiceCalls.length===3&&g.profileCalls.length===2,"duplicate completion or missing plan retry");
      check(g.choiceCalls.at(-1).requestedPlan==="member","retry did not use chosen plan");
      check(!document.getElementById("hh-registration-gate")&&window.HerdHarborRegistrationSafety.canStartWorkspace(),"successful registration did not unlock workspace");
      const prefill=window.HerdHarborRegistrationSafety.getOnboardingPrefill();
      check(prefill.ownerName==="Anne Marie"&&prefill.operationName==="Harbor Farm","operation prefill missing");
      g.user=null;document.dispatchEvent(new CustomEvent("herdharbor:auth-boundary"));
      check(!window.HerdHarborRegistrationSafety.getOnboardingPrefill(),"prefill leaked across boundary");
      out.dataset.status="pass";out.textContent="one-pass signup, validation, retry, signout, prefill and account fences";
    }catch(error){out.dataset.status="fail";out.textContent=error.stack||error.message;}
  }
  const scripts=[setup.toString()+";setup();",read("registration-safety-v1.8.1.js"),read("subscription-referral-policy-v1.8.1.js"),"document.addEventListener(\"DOMContentLoaded\",()=>("+exercise.toString()+")(),{once:true});"];
  writeFileSync(fixture,'<!doctype html><meta charset="utf-8"><output id="one-pass-result" data-status="pending"></output><form id="hh-signup-form"><input id="hh-signup-email" type="email"><input type="password"><button type="submit">Create account</button></form>'+scripts.map(src=>'<script>'+src.replaceAll("</script","<\\/script")+'</script>').join(""));
  const {html:dom}=dumpChromiumFixture(fixture,{virtualTimeMs:5000,maxBytes:8*1024*1024});
  const result=dom.match(/<output[^>]*id="one-pass-result"[^>]*>[\s\S]*?<\/output>/)?.[0]||"";
  assert.match(result,/data-status="pass"/,"One-pass registration workflow failed: "+result.slice(0,2000));
  console.log("Real Chromium one-pass registration gate: PASS");
}finally{rmSync(onePassTemp,{recursive:true,force:true});}
