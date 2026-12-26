(function(){
 "use strict";
 let enabled=false,owner=null,generation=0,pending={},deps=null,loaded=null,stylesheet=null;
 const current=()=>window.HerdHarborCloud?.getSession?.()?.user?.id||null;
 const nav=()=>document.querySelector('[data-route="documents"]');
 function update(){const n=nav();if(n){n.hidden=!enabled;n.setAttribute("aria-hidden",String(!enabled));}document.dispatchEvent(new CustomEvent("herdharbor:signing-availability",{detail:{enabled}}));}
 async function check(){
  const uid=current();if(uid===owner&&uid!==null)return;const seq=++generation;
  owner=uid;enabled=false;update();
  if(deps?.root){if(loaded)loaded.clear(deps.root);else deps.root.replaceChildren();}
  pending={};if(!uid)return;
  try{const result=await window.HerdHarborCloud.invokeFunction("electronic-signatures",{action:"availability"});if(seq!==generation||uid!==current())return;enabled=result?.enabled===true;update();if(enabled&&deps?.root?.classList.contains("active"))await render(deps);}
  catch{if(seq===generation){enabled=false;update();}}
 }
 async function render(next){
  deps=next;const uid=current(),seq=generation;const link=pending;
  if(!enabled||!uid){next.root.textContent="Documents & Signatures is not available for this account or is temporarily offline.";return;}
  if(!stylesheet){stylesheet=document.createElement("link");stylesheet.rel="stylesheet";stylesheet.href="signing-v2.0.6.css";document.head.append(stylesheet);}
  try{loaded??=await import("./signing-dashboard.mjs");if(uid!==current()||seq!==generation||!enabled)return;loaded.render(next.root,next,link);}
  catch{if(uid===current())next.root.textContent="The document interface could not load. Reconnect and try again.";}
 }
 window.HerdHarborSigningNav={get available(){return enabled&&current()===owner;},render,openLinked(context,navigate){if(!this.available)return;pending={...context};navigate("documents");},resetLink(){pending={};}};
 document.addEventListener("herdharbor:auth-session",()=>void check());
 document.addEventListener("herdharbor:membership-change",()=>void check());
 window.addEventListener("online",()=>{if(!enabled){owner=null;void check();}});
 if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",()=>void check(),{once:true});else void check();
})();
