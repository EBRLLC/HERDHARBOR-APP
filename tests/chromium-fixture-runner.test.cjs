const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

test("Chromium retries a pre-DOM process failure with a clean profile, but not a rendered failure", {skip: process.platform === "win32"}, async () => {
  const {dumpChromiumFixture} = await import("../scripts/lib/chromium-fixture.mjs");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "hh-runner-test-"));
  const prev = process.env.CHROME_BIN;
  try {
    const executable = path.join(temp, "fake chrome");
    const tracking = path.join(temp, "calls.jsonl");
    fs.writeFileSync(executable, "#!/usr/bin/env node\n" + `
      const fs = require("node:fs");
      const raw = process.argv.find(a => a.startsWith("--user-data-dir="));
      const profile = raw.slice(raw.indexOf("=") + 1);
      const track = ${JSON.stringify(tracking)};
      const previous = fs.existsSync(track) ? fs.readFileSync(track, "utf8") : "";
      fs.appendFileSync(track, JSON.stringify({ profile, url: process.argv.at(-1), exists: fs.existsSync(profile) }) + "\\n");
      if (!previous) {
        console.error("browser startup did not produce DOM");
        process.exit(1);
      }
      if (previous.split("\\n").filter(Boolean).length > 1) {
        console.log("<output data-status=fail>rendered assertion failure</output>");
        process.exit(1);
      }
      console.log("<output data-status=pass>ready</output>");
    `, {mode: 0o700});
    process.env.CHROME_BIN = executable;
    const fixture = path.join(temp, "plan #1.html");
    const result = dumpChromiumFixture(fixture);
    assert.equal(result.browser, executable);
    assert.match(result.html, /data-status=pass/);
    assert.throws(() => dumpChromiumFixture(fixture), /attempt=1.*exit=1/);
    const calls = fs.readFileSync(tracking, "utf8").trim().split("\n").map(JSON.parse);
    assert.equal(calls.length, 3, "rendered failures must not be retried");
    assert.equal(new Set(calls.map(c => c.profile)).size, 3);
    assert.ok(calls.every(c => c.exists && c.url.endsWith("plan%20%231.html")));
    assert.ok(calls.every(c => !fs.existsSync(c.profile)), "temporary browser profiles are removed");
  } finally {
    if (prev === undefined) delete process.env.CHROME_BIN;
    else process.env.CHROME_BIN = prev;
    fs.rmSync(temp, {recursive: true, force: true});
  }
});
