"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const workflow=fs.readFileSync(path.join(__dirname,"../.github/workflows/v2.0.0-production-pages.yml"),"utf8");
test("main-branch Pages verification validates the approved version without bypassing inherited regression",()=>{
 assert.match(workflow,/name: HerdHarbor production Pages verification/);
 assert.match(workflow,/npm run test:v2\.0\.0-final/);
 assert.match(workflow,/npm run test:v2\.0\.2-review/);
 assert.match(workflow,/Verify reviewed PR provenance/);
 assert.match(workflow,/Require production Sentry DSN/);
 assert.match(workflow,/Require GitHub Actions Pages source before publishing/);
 assert.match(workflow,/verify-release-candidate-artifact\.mjs _site "\$APPROVED_RELEASE_VERSION" "\$RELEASE_SHA"/);
 assert.doesNotMatch(workflow,/grep -q 'version: "2\.0\.0"'/);
});
test("Pages static artifact requires complete new canine offline assets",()=>{
 for(const name of [
   "canine-breeds-v2.0.1.js",
   "canine-identity-v2.0.1.css",
   "canine-identity-v2.0.1.js",
   "canine-lineage-v2.0.1.js",
   "canine-pedigree-print-v2.0.1.js"
 ])assert.ok(workflow.includes("test -s _site/"+name),name);
});
