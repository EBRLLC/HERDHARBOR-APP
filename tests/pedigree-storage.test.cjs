"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const appRuntime = fs.readFileSync(path.join(root, "herdharbor-app-runtime.js"), "utf8");
const cloud = fs.readFileSync(path.join(root, "herdharbor-cloud.js"), "utf8");

assert.match(appRuntime, /const ATTACHMENT_DB = "herdharbor_attachments_v1"/);
assert.match(appRuntime, /indexedDB\.open\(ATTACHMENT_DB, 1\)/);
assert.match(appRuntime, /createObjectStore\(ATTACHMENT_STORE\)/);
assert.match(appRuntime, /async function migratePedigreeAttachments\(\)/);
assert.match(appRuntime, /navigator\.storage\?\.persist/);
assert.match(appRuntime, /await putPedigreeAttachment\(pedigreeId, sourceDocument\)/);
assert.match(appRuntime, /sourceDataUrl: ""/);
assert.match(appRuntime, /attachmentStored: Boolean\(sourceDocument\?\.dataUrl\)/);
assert.match(appRuntime, /async function stateWithPedigreeAttachments\(\)/);
assert.match(appRuntime, /window\.HerdHarborAttachments = \{ stateWithPedigreeAttachments \}/);
assert.match(appRuntime, /await deletePedigreeAttachment\(id\)/);
// Device reset is disabled; attachment deletion must remain record scoped.
assert.doesNotMatch(appRuntime, /indexedDB\.deleteDatabase\s*\(/);
const clearAt = appRuntime.indexOf("async function clearData()");
const clearEnd = appRuntime.indexOf("window.HerdHarborApp = Object.freeze(", clearAt);
assert.ok(clearAt >= 0 && clearEnd > clearAt);
assert.doesNotMatch(appRuntime.slice(clearAt, clearEnd), /deletePedigreeAttachment|canonicalStateStore|saveState\(/);
assert.doesNotMatch(appRuntime, /remove large pedigree documents or animal photos/);
assert.match(cloud, /async function downloadSafetyBackup\(\)/);
assert.match(cloud, /HerdHarborAttachments\?\.stateWithPedigreeAttachments/);
assert.match(cloud, /version: window\.HerdHarborBuild\?\.version \|\| "2\.0\.5"/);
assert.match(cloud, /function removeRedundantStateCache\(userId\)/);
assert.match(cloud, /safeStorageRemove\(cacheKey\(userId\)\)/);
assert.match(cloud, /function handleCanonicalStateCommit\(detail\)/);
assert.match(cloud, /removeRedundantStateCache\(userId\)/);

console.log("expanded pedigree attachment storage and backup tests passed");
