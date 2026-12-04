import assert from "node:assert/strict";
import { readFileSync,writeFileSync,mkdtempSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath,pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
const dir=fileURLToPath(new URL("../",import.meta.url));
const read=p=>readFileSync(join(dir,p),"utf8");
const cloud=read("herdharbor-cloud.js"),app=read("herdharbor-app-runtime.js"),index=read("index.html");
const slice=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i);assert.ok(i>=0&&j>i);return s.slice(i,j);};
const auth=slice(cloud,"  function buildAuthRoot()","  let authOnlyRecoveryOwner");
const onboarding=slice(app,"  function handleOnboarding(event)","  function navigate(route)");
const form=slice(index,'<form id="onboarding-form"','    </div>\n  </section>');
const js=`
let session=null,recoveryMode=false,ready=false,throwSignup=false,signupCount=0,resendCount=0,signupArgs=null,signInError=null,wait=null,release=null,mode="";
const ensureStyles=()=>{},buildAccountControls=()=>{},startFreshAuthOnlyWorkspace=async()=>{},refreshAuthenticatedAccountData=async()=>{};
const client={rpc:async name=>{if(wait)await wait;return {data:ready,error:null};},auth:{
 signUp:async args=>{signupCount++;signupArgs=args;if(throwSignup)throw Error("network");return {data:{session:null},error:null};},
 signInWithPassword:async()=>({error:signInError}),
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
  check(get("hh-signin-email").value==="breeder@example.invalid"&&get("hh-signup-form").hidden,"confirmation returns to prefilled signin");
  check(get("hh-signup-password").value===""&&get("hh-signup-confirm").value==="","password cleanup");
  check(!/Account created/.test(get("hh-auth-message").textContent),"confirmation message avoids falsely confirming creation");
  get("hh-resend-confirmation").click();await tick();check(resendCount===0,"confirmation cooldown");
  signInError={code:"email_not_confirmed"};get("hh-signin-password").value="old";submit("hh-signin-form");await tick();
  check(/Confirm your email/.test(get("hh-auth-message").textContent),"unconfirmed account has recovery instructions");
  // Rebind after fresh page-equivalent session so cooldown can be tested without time manipulation.
  get("hh-auth-root").remove();showAuth("signin");get("hh-signin-email").value="breeder@example.invalid";
  get("hh-resend-confirmation").click();await tick();get("hh-resend-confirmation").click();await tick();
  check(resendCount===1&&!get("hh-signin-tab").disabled,"resend and throttle");
  const f=get("onboarding-form"),submitSetup=()=>handleOnboarding({preventDefault(){},currentTarget:f});
  session={user:{id:"synthetic",email:"breeder@example.invalid"}};unlockApp();
  check(f.elements.email.value==="breeder@example.invalid","verified email prefill on unlock");
  f.elements.operationName.value="  ";f.elements.ownerName.value="Breeder";check(submitSetup()===false&&writes===0,"blank operation rejected");
  f.elements.operationName.value="Test Farm";
  check(submitSetup()===false&&state.profile===null&&shown===0,"failed local profile storage remains onboarding");
  saveOK=true;check(submitSetup()===true&&state.profile.operationName==="Test Farm"&&shown===1,"successful profile commit");
  check(submitSetup()===false&&writes===2,"double setup cannot overwrite profile");
  result.dataset.status="pass";result.textContent="Signup validation, fail-closed provisioning, duplicate request lock, network recovery, confirmation resend, email prefill, and durable onboarding passed.";
 }catch(e){result.dataset.status="fail";result.textContent=e.stack||String(e);}
})();
`;
const temp=mkdtempSync(join(tmpdir(),"hh-signup-"));
try{
 const fixture=join(temp,"signup.html");
 writeFileSync(fixture,'<!doctype html><meta charset="utf-8"><output id="signup-result" data-status="pending"></output>'+form+'<script>'+js.replaceAll("</script","<\\/script")+'</script>');
 const binaries=[process.env.CHROME_BIN,"google-chrome","chromium","chromium-browser"].filter(Boolean);let dom="",binary="";
 for(const executable of binaries){
   try{dom=execFileSync(executable,["--headless","--no-sandbox","--disable-gpu","--disable-dev-shm-usage","--disable-background-networking","--no-first-run","--virtual-time-budget=5000","--dump-dom",pathToFileURL(fixture).href],{encoding:"utf8",timeout:60000,maxBuffer:5*1024*1024,stdio:["ignore","pipe","pipe"]});binary=executable;break;}catch(error){if(error.code==="ENOENT")continue;throw error;}
 }
 assert.ok(binary,"Chromium required");
 const result=dom.match(/<output[^>]*id="signup-result"[^>]*>[\s\S]*?<\/output>/)?.[0]||"";
 assert.match(result,/data-status="pass"/,"Signup browser regression failed: "+result.slice(0,1200));
 console.log("Actual Chromium signup/onboarding DOM test: PASS ("+binary+")");console.log(result.replace(/<[^>]+>/g,""));
}finally{rmSync(temp,{recursive:true,force:true});}
