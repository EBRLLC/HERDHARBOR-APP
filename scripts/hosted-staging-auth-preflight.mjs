import assert from "node:assert/strict";
const STAGING = "https://vaxsrkhiidoxctrtzkug.supabase.co";
function validate(value,key) {
  if (!value) throw new Error("Missing staging URL");
  let u;
  try { u = new URL(value); } catch { throw new Error("Invalid staging URL"); }
  assert.equal(u.origin,STAGING,"Refusing any non-staging origin");
  assert.ok(!u.username&&!u.password&&!u.search&&!u.hash&&(u.pathname==="/"||u.pathname===""),"Staging URL must be an HTTPS origin");
  assert.ok(typeof key==="string"&&(key.startsWith("sb_publishable_")||key.startsWith("eyJ")),"Missing staging publishable key");
  // Legacy JWTs must be anon for this probe.
  if(key.startsWith("eyJ")) {
    const claims=JSON.parse(Buffer.from(key.split(".")[1],"base64url").toString());
    assert.equal(claims.role,"anon","Refusing privileged legacy key");
    assert.equal(claims.ref,"vaxsrkhiidoxctrtzkug","Refusing key from non-staging project");
  }
  return u.origin;
}
if(process.argv.includes("--self-test")) {
  assert.equal(validate(STAGING,"sb_publishable_synthetic"),STAGING);
  for(const bad of ["https://okynebbksifqppwicghj.supabase.co","http://vaxsrkhiidoxctrtzkug.supabase.co",STAGING+"/other","https://other.invalid"]) {
    assert.throws(()=>validate(bad,"sb_publishable_synthetic"));
  }
  assert.throws(()=>validate(STAGING,"sb_secret_synthetic"));
  console.log("Staging-only target and public-key validation passed.");
} else {
  try {
    const key=process.env.HH_STAGE_PUBLISHABLE_KEY;
    const origin=validate(process.env.HH_STAGE_SUPABASE_URL,key);
    async function probe(path,phase,options={}) {
      let response;
      try {
        response=await fetch(origin+path,{
          ...options,headers:{apikey:key,Accept:"application/json","Content-Type":"application/json"},
          redirect:"error",signal:AbortSignal.timeout(15000)
        });
      } catch {
        throw new Error(phase+" network connection or timeout");
      }
      console.log(phase+": HTTP "+response.status);
      return response;
    }
    // A sleeping free-tier service may need a short startup window. Retry
    // only transient gateway/availability errors, never authorization failures.
    let health;
    for (let attempt=1;attempt<=3;attempt++) {
      try { health=await probe("/auth/v1/health","GoTrue health"); }
      catch(error) {
        if(attempt===3) throw error;
      }
      if(health?.ok || (health && ![502,503,504,522,523,524].includes(health.status))) break;
      if(attempt<3) await new Promise(resolve=>setTimeout(resolve,5000*attempt));
    }
    assert.ok(health?.ok,"Staging Auth health unavailable");
    const settings=await probe("/auth/v1/settings","GoTrue settings");
    assert.ok(settings.ok,"Staging Auth settings unavailable");
    // RPC readiness false/missing is recorded separately; older staging schemas
    // can still exercise existing signed-in users using the main acceptance script.
    const ready=await probe("/rest/v1/rpc/herdharbor_normalized_signup_ready","S20 readiness RPC",{method:"POST",body:"{}"});
    if(ready.ok) {
      const result=await ready.json();
      console.log("S20 hosted readiness: "+(result===true?"true":"false"));
    } else if(ready.status===404) {
      console.log("S20 readiness RPC not available; new signup verification remains blocked.");
    } else {
      throw new Error("Staging REST readiness probe failed (HTTP "+ready.status+")");
    }
  } catch (error) {
    // Do not print response bodies, URLs, credentials, tokens or stack traces.
    const message=error instanceof Error?error.message:"Unexpected preflight failure";
    const safe=/^(GoTrue (health|settings) network connection or timeout|S20 readiness RPC network connection or timeout|Staging Auth (health|settings) unavailable|Staging REST readiness probe failed \(HTTP [0-9]{3}\)|Missing staging publishable key|Missing staging URL|Invalid staging URL|Refusing any non-staging origin|Refusing privileged legacy key|Refusing key from non-staging project|Staging URL must be an HTTPS origin)$/.test(message);
    console.error("STAGING PREFLIGHT FAILED: "+(safe?message:"Invalid or unavailable staging configuration"));
    process.exitCode=1;
  }
}
