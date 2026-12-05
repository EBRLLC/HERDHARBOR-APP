"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const exists = (p) => fs.existsSync(path.join(root, p));

const ciPath = ".github/workflows/v2.0.0-ci.yml";
const pagesPath = ".github/workflows/v2.0.0-production-pages.yml";
const acceptancePath = ".github/workflows/v2.0.0-production-acceptance.yml";
const ci = read(ciPath);
const pages = read(pagesPath);
const acceptance = read(acceptancePath);

test("2.0.0 workflows are the only active current-release workflow files", () => {
  for (const p of [ciPath, pagesPath, acceptancePath]) assert.equal(exists(p), true, p);
  for (const p of [
    ".github/workflows/v1.8.4-ci.yml",
    ".github/workflows/v1.8.4-production-pages.yml",
    ".github/workflows/v1.8.4-production-acceptance.yml"
  ]) assert.equal(exists(p), false, p);
});

test("CI presents 2.0.4 release-candidate names and still validates stacked release PRs", () => {
  assert.match(ci, /^name: HerdHarbor 2\.0\.4 release-candidate CI$/m);
  assert.match(ci, /branches: \[main,[^\n]*'marketplace-comms\/app-\*'[^\n]*'ownership-transfer\/phase-\*'\]/);
  assert.match(ci, /group: herdharbor-v2\.0\.4-ci-/);
  assert.match(ci, /Verify repository governance and current 2\.0\.4 release-candidate contract/);
  assert.match(ci, /Verify canonical engine ownership explicitly/);
  assert.match(ci, /npm run test:governance/);
  assert.match(ci, /Android 2\.0\.4 review bundle/);
  assert.match(ci, /herdharbor-v2\.0\.4-monitoring-bundle/);
  assert.match(ci, /herdharbor-v2\.0\.4-unsigned-aab/);
  assert.doesNotMatch(ci, /Alpha v1\.8\.4|current v1\.8\.4 release|Android v1\.8\.4/);
});

test("production Pages verification validates an approved version without becoming a second publisher", () => {
  assert.match(pages, /^name: HerdHarbor production Pages verification$/m);
  assert.match(pages, /npm run test:v2\.0\.0/);
  assert.match(pages, /release_version:/);
  assert.match(pages, /verify-release-candidate-artifact\.mjs _site "\$APPROVED_RELEASE_VERSION" "\$RELEASE_SHA"/);
  assert.match(pages, /Verify reviewed PR provenance/);
  assert.match(pages, /commits\/\{sha\}\/pulls/);
  assert.match(pages, /Production verification blocked: main commit is not traceable to a merged PR/);
  assert.match(pages, /RELEASE_SHA="\$\(git rev-parse HEAD\)"/);
  assert.match(pages, /test "\$RELEASE_SHA" = "\$\{GITHUB_SHA\}"/);
  assert.match(pages, /generate-release-assets\.mjs _site/);
  assert.match(pages, /Require GitHub Actions Pages source before publishing/);
  assert.match(pages, /actions\/deploy-pages@v4/);
  assert.match(pages, /actions\/upload-pages-artifact@v3/);
  assert.doesNotMatch(pages, /Wait for branch-source Pages publisher|sleep 10/);
  assert.doesNotMatch(pages, /npm run test:v1\.8\.4|HerdHarbor@1\.8\.4|version: "1\.8\.4"/);
});

test("production acceptance identifies and tests the 2.0.2 release", () => {
  assert.match(acceptance, /^name: HerdHarbor 2\.0\.2 production acceptance$/m);
  assert.match(acceptance, /HERDHARBOR_BUILD_ID: v2\.0\.2-production-acceptance/);
  assert.match(acceptance, /npm run test:v2\.0\.0/);
  assert.match(acceptance, /HerdHarbor 2\.0\.2 protected production acceptance finished/);
  assert.doesNotMatch(acceptance, /Alpha v1\.8\.4|test:v1\.8\.4|v1\.8\.4-production-acceptance/);
});

test("2.0.4 Pages readiness is read-only and hosted Auth is manual and staging-only", () => {
  const pagesGate = ci.slice(ci.indexOf("  pages-release-readiness:"), ci.indexOf("  canine-pdf-render-acceptance:"));
  assert.match(pagesGate, /github.head_ref == 'feature\/2\.0\.4-shared-pedigree-integrity'/);
  assert.match(pagesGate, /head.repo.full_name == github.repository/);
  assert.match(pagesGate, /pages: read/);
  assert.doesNotMatch(pagesGate, /deploy-pages|pages: write/);
  const staging = ci.slice(ci.indexOf("  staging-authenticated-http:"));
  const prGate = staging.slice(staging.indexOf("(github.event_name == 'pull_request'"));
  assert.match(staging, /workflow_dispatch'[\s\S]*inputs\.run_staging_auth[\s\S]*refs\/heads\/feature\/2\.0\.4-shared-pedigree-integrity/);
  assert.doesNotMatch(prGate, /2\.0\.4-shared-pedigree-integrity/);
  assert.match(staging, /environment: staging/);
});
