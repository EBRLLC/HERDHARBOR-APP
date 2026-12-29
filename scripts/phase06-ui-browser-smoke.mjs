import assert from "node:assert/strict";
import { readFileSync, writeFileSync, copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dumpChromiumFixture } from "./lib/chromium-fixture.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = name => readFileSync(join(root, name), "utf8");
const app = read("herdharbor-app-runtime.js");
function slice(source, start, end) {
  const i = source.indexOf(start), j = source.indexOf(end, i + start.length);
  assert.ok(i >= 0 && j > i, start);
  return source.slice(i, j);
}
const base = [
  'const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>[...r.querySelectorAll(s)], esc=String;',
  'let runtimeInitialized=true, prompts=0, allowDiscard=false;',
  'const toast=()=>{}, adoptSameTabCloudReplacement=()=>false, renderCurrentView=()=>{};',
  'window.confirm=()=>{prompts++;return allowDiscard;};',
  slice(app, "  let dialogIntent =", "  let symptomView"),
  slice(app, "  function bindSharedModalEvents()", "  function field("),
  slice(app, "  function greatPyreneesOutline()", "  function defaultHerdHarborLogo()"),
  'bindSharedModalEvents();'
].join("\n");
const markup = slice(read("index.html"), '  <div id="modal-backdrop"', '  <script src="vendor/supabase');
const css = read("herdharbor-index-shell.css");
const escapeScript = s => s.replaceAll("</script", "<\\/script");
const temp = mkdtempSync(join(tmpdir(), "hh-phase06-"));
try {
  copyFileSync(join(root, "great-pyrenees-avatar-v1.png"), join(temp, "great-pyrenees-avatar-v1.png"));
  const body = '<output id="result" data-status="pending"></output><div id="onboarding" hidden></div>' +
    '<main id="app-shell"><section class="view active"><button id="opener">Open editor</button></section></main>' +
    '<dialog id="other-overlay" role="dialog"><input id="other-input"></dialog>' + markup;
  async function exercise() {
    const out = $("#result");
    const check = (condition, message) => { if (!condition) throw Error(message); };
    const tick = () => new Promise(resolve => setTimeout(resolve, 70));
    const key = (node, key, shiftKey = false) => node.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true }));
    function open() {
      $("#opener").focus();
      openModal("Edit", '<form><input id="edit-name" value="original"><button type="button" id="last">Cancel</button></form>');
      $("#last").addEventListener("click", () => closeModal("cancel"));
    }
    function dirty() {
      $("#edit-name").value = "unsaved draft";
      $("#edit-name").dispatchEvent(new Event("input", { bubbles: true }));
    }
    try {
      $("#onboarding").inert = true;
      open(); await tick();
      check(document.activeElement.id === "edit-name", "initial input focus");
      check($("#app-shell").inert, "background inert");
      const rect = $(".modal").getBoundingClientRect();
      check(rect.width > 0 && rect.left >= -1 && rect.right <= innerWidth + 1, "modal fits viewport");
      $("#last").focus();
      check(!key($("#last"), "Tab") && document.activeElement.id === "modal-close", "forward Tab wrap");
      check(!key($("#modal-close"), "Tab", true) && document.activeElement.id === "last", "reverse Tab wrap");
      dirty(); key($("#edit-name"), "Escape");
      check(prompts === 1 && modalVisible() && $("#edit-name").value === "unsaved draft", "dirty Escape rejected");
      $("#modal-close").click();
      check(prompts === 2 && modalVisible(), "dirty X rejected");
      $("#modal-backdrop").click();
      check(prompts === 3 && modalVisible(), "dirty backdrop rejected");
      $("#last").click();
      check(prompts === 4 && modalVisible(), "dirty cancel rejected");
      closeModal("saved");
      check(prompts === 4 && !modalVisible(), "save closes silently");
      check(document.activeElement.id === "opener" && !$("#app-shell").inert && $("#onboarding").inert, "restore focus and prior inert");
      open(); await tick(); $("#modal-close").click();
      check(prompts === 4 && !modalVisible(), "pristine closes silently");
      $("#opener").focus(); openModal("Read only", "<p>No editable controls</p>"); await tick();
      check(document.activeElement.id === "modal-close", "read-only focus");
      closeModal("cancel");
      open(); dirty(); closeModal("account-boundary"); await tick();
      check(!modalVisible() && $("#modal-content").innerHTML === "" && !$("#app-shell").inert && prompts === 4, "forced close clears without prompting");
      open(); closeModal("saved"); await tick();
      check(document.activeElement.id === "opener", "cancelled initial focus timer");
      open(); await tick();
      $("#other-overlay").showModal(); $("#other-input").focus();
      key($("#other-input"), "Escape");
      check(modalVisible(), "shared modal must not consume sibling dialog Escape");
      $("#other-overlay").close(); closeModal("saved");
      open(); dirty(); allowDiscard = true; $("#modal-backdrop").click();
      check(!modalVisible() && prompts === 5, "accepted dirty dismissal");
      out.dataset.status = "pass";
      out.textContent = "focus, modal ownership, dismissal and account boundary passed";
    } catch (error) {
      out.dataset.status = "fail"; out.textContent = error.message;
    }
  }
  const frameHtml = '<!doctype html><meta charset="utf-8"><style>' + css + '</style><body>' + body +
    '<script>' + escapeScript(base + "\n(" + exercise.toString() + ")();") + '</script>';
  function host(html) {
    const sizes = [[320,568],[390,700],[768,800],[1280,900]];
    const results = [];
    function next() {
      if (!sizes.length) {
        const out = document.querySelector("#summary");
        out.dataset.status = results.every(r => r.status === "pass") ? "pass" : "fail";
        out.textContent = JSON.stringify(results);
        return;
      }
      const [width,height] = sizes.shift();
      const frame = document.createElement("iframe");
      frame.style.cssText = "display:block;border:0;width:" + width + "px;height:" + height + "px";
      frame.srcdoc = html; document.body.append(frame);
      const timer = setInterval(() => {
        const out = frame.contentDocument?.querySelector("#result");
        if (!out || out.dataset.status === "pending") return;
        clearInterval(timer);
        results.push({width,status:out.dataset.status,message:out.textContent});
        frame.remove(); next();
      },20);
    }
    next();
  }
  const fixture = join(temp,"modal.html");
  writeFileSync(fixture, '<!doctype html><meta charset="utf-8"><output id="summary" data-status="pending"></output><script>' +
    escapeScript("(" + host.toString() + ")(" + JSON.stringify(frameHtml) + ");") + '</script>');
  const result = dumpChromiumFixture(fixture, {virtualTimeMs:8000});
  const summary = result.html.match(/<output id="summary"[^>]*>.*?<\/output>/s)?.[0] || "";
  assert.match(summary, /data-status="pass"/, summary || result.html.slice(0,500));
  console.log("Phase 06 Chromium modal: " + summary);
  const assetFixture = join(temp,"asset.html");
  // A dump-dom run advances virtual time; Image.decode() can wait for a
  // compositor frame that never occurs in that mode. Inspect the actual
  // printed image's completed load and intrinsic dimensions instead.
  function verifyPrintAvatar() {
    const out = document.querySelector("#result");
    const frame = document.createElement("iframe");
    const expected = new URL("great-pyrenees-avatar-v1.png", document.baseURI).href;
    let deadline;
    function finish(ok, message) {
      if (out.dataset.status !== "pending") return;
      clearTimeout(deadline);
      out.dataset.status = ok ? "pass" : "fail";
      out.textContent = message;
    }
    function check() {
      try {
        const image = frame.contentDocument?.querySelector("img");
        if (!image) return;
        if (image.src !== expected) return finish(false, "Wrong print avatar URL: " + image.src);
        if (!image.complete) return;
        finish(image.naturalWidth === 512 && image.naturalHeight === 512,
          "Print avatar intrinsic size: " + image.naturalWidth + "x" + image.naturalHeight);
      } catch (error) { finish(false, error.message); }
    }
    // Register before setting srcdoc or attaching the frame. Poll as well
    // so cached resources and missed load events cannot strand the test.
    frame.addEventListener("load", check);
    const poll = setInterval(() => {
      check();
      if (out.dataset.status !== "pending") clearInterval(poll);
    }, 25);
    deadline = setTimeout(() => {
      check();
      finish(false, "Timed out waiting for the print iframe image to finish loading");
    }, 3000);
    frame.srcdoc = greatPyreneesOutline();
    document.body.append(frame);
    check();
  }
  writeFileSync(assetFixture, '<!doctype html><meta charset="utf-8"><output id="result" data-status="pending"></output>' +
    '<script>' + escapeScript('const esc=String;\n' + slice(app,"  function greatPyreneesOutline()","  function defaultHerdHarborLogo()") +
      '\n(' + verifyPrintAvatar.toString() + ')();') + '</script>');
  const asset = dumpChromiumFixture(assetFixture, { virtualTimeMs: 5000 });
  const assetResult = asset.html.match(/<output id="result"[^>]*>.*?<\/output>/s)?.[0] || "";
  assert.match(assetResult,/data-status="pass"/,assetResult || asset.html.slice(0,500));
  console.log("Phase 06 Chromium shared avatar: " + assetResult);
} finally {
  rmSync(temp,{recursive:true,force:true});
}
