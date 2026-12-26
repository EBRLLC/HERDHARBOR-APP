"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const appRuntime = fs.readFileSync(path.join(root, "herdharbor-app-runtime.js"), "utf8");
const animalProfileRuntime = fs.readFileSync(path.join(root, "animal-profile-runtime-v1.8.3.js"), "utf8");
const breedingLitterRuntime = fs.readFileSync(path.join(root, "breeding-litter-runtime-v1.8.3.js"), "utf8");
const salesCustomerRuntime = fs.readFileSync(path.join(root, "sales-customer-runtime-v1.8.3.js"), "utf8");
const spreadsheet = fs.readFileSync(path.join(root, "spreadsheet-import.js"), "utf8");
const cloud = fs.readFileSync(path.join(root, "herdharbor-cloud.js"), "utf8");

const gates = (appRuntime + "\n" + animalProfileRuntime + "\n" + breedingLitterRuntime + "\n" + salesCustomerRuntime).match(/allowsAnimalTransition\(/g) || [];
assert.ok(gates.length >= 7, "all active-animal creation/import/reactivation paths use the centralized Junior gate");
assert.match(animalProfileRuntime, /const nextAnimals = \[\.\.\.\(liveState\.animals \|\| \[\]\), newAnimal\];\s*if \(!checkSharedIntegrity\(nextAnimals\) \|\| !deps\.allowsAnimalTransition\(liveState\.animals \|\| \[\], nextAnimals\)\) return;/, "new animal path is gated");
assert.match(animalProfileRuntime, /deps\.allowsAnimalTransition\(liveState\.animals, nextAnimals\)/, "animal edit/reactivation path is gated");
assert.match(breedingLitterRuntime, /openOffspringCreator[\s\S]*?allowsAnimalTransition\(stateNow\(\)\.animals, \[\.\.\.stateNow\(\)\.animals, \.\.\.created\]\)/, "offspring creation is gated");
assert.match(salesCustomerRuntime, /handleTransferImport[\s\S]*?allowsAnimalTransition\(stateNow\(\)\.animals, \[\.\.\.stateNow\(\)\.animals, \.\.\.added\]\)/, "transfer import is gated");
assert.match(appRuntime, /handleSpreadsheetImport[\s\S]*?allowsAnimalTransition\(state\.animals, \[\.\.\.state\.animals, \.\.\.records\.animals\], candidateHerd\)/, "spreadsheet import is gated");
assert.match(appRuntime, /async function importData[\s\S]*?allowsAnimalTransition\(state\.animals, imported\.animals, imported\)/, "backup restore is gated");
assert.match(appRuntime, /loadDemoData[\s\S]*?allowsAnimalTransition\(state\.animals, \[\.\.\.state\.animals, \.\.\.demoAnimals\]\)/, "demo records cannot bypass the limit");
assert.match(cloud, /function allowAnimalStateTransition/, "cloud state transitions use the centralized Junior gate");
assert.match(cloud, /syncValueToCloud[\s\S]*?allowAnimalStateTransition\(/, "cloud uploads and merges are gated");
assert.match(cloud, /checkForCloudChanges[\s\S]*?allowAnimalStateTransition\(/, "multi-device cloud updates are gated");
assert.match(cloud, /resolveConflict[\s\S]*?allowAnimalStateTransition\(/, "manual cloud conflict resolution is gated");
assert.match(cloud, /await loadAccessProfile\(\);[\s\S]*?const \{ data, error \} = await fetchCloudRecord/, "cloud hydration verifies entitlement before applying records");
assert.match(appRuntime, /const APP_VERSION = window\.HerdHarborBuild\?\.version \|\| "2\.0\.5";/, "embedded app metadata uses the stable 2.0.0 release fallback");
assert.match(cloud, /version: window\\.HerdHarborBuild\\?\\.version \\|\\| "2\\.0\\.0"[\\s\\S]*?backupType: "local-safety-backup"/, "safety backups identify the current stable app release");
assert.match(appRuntime, /\["Sold", "Deceased", "Archived", "Ancestor Only"\]/);
assert.match(animalProfileRuntime, /"Archived", "Ancestor Only"/);
assert.match(spreadsheet, /"Archived"/);
assert.match(spreadsheet, /Active,Breeding,Growing,Retired,For Sale,Reserved,Sold,Deceased,Archived,Ancestor Only/);
assert.doesNotMatch(appRuntime + "\n" + animalProfileRuntime + "\n" + breedingLitterRuntime + "\n" + salesCustomerRuntime, /slice\(0,\s*5\)|splice\([^\n]*active/i, "downgrades do not delete or hide animals");

console.log("Alpha v1.7.1 Junior animal-entry and data-preservation tests passed");
