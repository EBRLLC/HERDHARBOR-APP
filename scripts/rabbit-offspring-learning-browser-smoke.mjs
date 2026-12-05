import { dumpChromiumFixture } from "./lib/chromium-fixture.mjs";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";
import { existsSync } from "node:fs";

const fixture=resolve(dirname(fileURLToPath(import.meta.url)),"../tests/fixtures/rabbit-offspring-learning-browser.html");
if(!existsSync(fixture))throw Error("Rabbit genetics browser fixture missing");
const {html:dom,browser:binary}=dumpChromiumFixture(fixture);
const item=dom.match(/<output[^>]*id="rabbit-learning-result"[^>]*>[\s\S]*?<\/output>/i)?.[0]||"";
const valid=/<output\b[^>]*id="rabbit-learning-result"[^>]*data-status="pass"/.test(item)||
 /<output\b[^>]*data-status="pass"[^>]*id="rabbit-learning-result"/.test(item);
const display=item.replace(/<[^>]+>/g,"").replace(/&quot;/g,'"').replace(/&amp;/g,"&");
if(!valid)throw Error("Rabbit genetics offspring click regression failed: "+display.slice(0,9000)+
 " DOM excerpt: "+dom.slice(-3500));
console.log("Rabbit offspring genetic learning canonical-state browser test: PASS ("+binary+")");
console.log(display);
