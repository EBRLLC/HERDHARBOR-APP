import { dumpChromiumFixture } from "./lib/chromium-fixture.mjs";
import {fileURLToPath} from 'node:url';
import {resolve,dirname} from 'node:path';
import {existsSync} from 'node:fs';
const here=dirname(fileURLToPath(import.meta.url));
const fixture=resolve(here,'../tests/fixtures/v2.0.3-browser-smoke.html');
if(!existsSync(fixture))throw Error('Browser fixture missing');
const {html,browser:used}=dumpChromiumFixture(fixture,{maxBytes:5*1024*1024});
if(!/id="hh203-result"[^>]*data-status="pass"/.test(html)&&
   !/data-status="pass"[^>]*id="hh203-result"/.test(html)){
 const excerpt=html.match(/<output[^>]*id="hh203-result"[^>]*>[\s\S]*?<\/output>/)?.[0]||html.slice(-900);
 throw Error('Real Chromium integration smoke did not pass: '+excerpt);
}
console.log('HerdHarbor 2.0.3 headless Chromium module and DOM integration: PASS ('+used+')');
