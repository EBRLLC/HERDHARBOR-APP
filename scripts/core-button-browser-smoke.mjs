import { dumpChromiumFixture } from "./lib/chromium-fixture.mjs";
import {fileURLToPath} from "node:url";
import {resolve,dirname} from "node:path";
import {existsSync} from "node:fs";

const here=dirname(fileURLToPath(import.meta.url));
const fixture=resolve(here,"../tests/fixtures/core-button-browser-smoke.html");
if(!existsSync(fixture))throw Error("Core button browser fixture missing");
const {html,browser}=dumpChromiumFixture(fixture,{virtualTimeMs:4000,maxBytes:8*1024*1024});
const output=html.match(/<output[^>]*id="hh-core-actions-result"[^>]*>[\s\S]*?<\/output>/)?.[0]||
 html.match(/<output[^>]*data-status="[^"]+"[^>]*id="hh-core-actions-result"[^>]*>[\s\S]*?<\/output>/)?.[0]||html.slice(-3000);
const isPass=/id="hh-core-actions-result"[^>]*data-status="pass"/.test(html)||
  /data-status="pass"[^>]*id="hh-core-actions-result"/.test(html);
if(!isPass)throw Error("Core button browser smoke failed: "+output.slice(0,7000));
const message=output.replace(/<[^>]+>/g,"").replace(/&quot;/g,'"').replace(/&amp;/g,"&");
console.log("HerdHarbor real Chromium core action smoke: PASS ("+browser+")");
console.log(message);
