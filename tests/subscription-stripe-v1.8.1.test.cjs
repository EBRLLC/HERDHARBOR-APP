"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const read = (name) => fs.readFileSync(name, "utf8");
const provider = read("subscription-stripe-provider-v1.8.0.js");
const bridge = read("subscription-stripe-launch-bridge-v1.8.1.js");
const launch = read("subscription-launch-v1.8.1.js");
const referralPolicy = read("subscription-referral-policy-v1.8.1.js");
const build = read("herdharbor-build.js");
const sw = read("service-worker.js");
const billing = read("supabase/functions/subscription-billing/index.ts");
const webhook = read("supabase/functions/subscription-webhook/index.ts");
const correction = read("supabase/v1.8.0-stripe-price-id-correction.sql");
const memberUi = read("subscription-member-ui-v1.8.0.css");

const PRICE_IDS = [
  "price_1ULUrdGlRukEX5RKGGNnLYR5",
  "price_1UCOwAGlRukEX5RK34xr9dQS",
  "price_1UCOjrGlRukEX5RK9my06yUP",
  "price_1UCOvPGlRukEX5RKJA05lDmb",
  "price_1UCOuYGlRukEX5RKo6LUWZq3",
  "price_1UCOnnGlRukEX5RK36kjzNZ6"
];

test("v1.8.1 keeps Founder private at $7.99 monthly while Member remains $14.99 monthly", () => {
  for (const id of PRICE_IDS) assert.match(correction, new RegExp(id));
  assert.match(billing, /price_1UCOjrGlRukEX5RK9my06yUP/);
  assert.match(billing, /FOUNDER_MONTH = \{ priceId: "price_1ULUrdGlRukEX5RKGGNnLYR5", cents: 799 \}/);
  assert.match(billing, /Founder pricing is available only to accounts already granted Founder eligibility/);
  assert.match(billing, /HerdHarbor Business is coming soon/);
  assert.match(billing, /HerdHarbor Founder is \$7\.99\/month and Member is \$14\.99\/month/);
});

test("Stripe credentials stay server-side and browser billing reuses HerdHarbor auth transport", () => {
  assert.doesNotMatch(provider, /sk_(?:live|test)_/i);
  assert.doesNotMatch(provider, /whsec_/i);
  assert.doesNotMatch(provider, /STRIPE_SECRET_KEY/);
  assert.match(provider, /HerdHarborCloud/);
  assert.match(provider, /invokeFunction\("subscription-billing"/);
  assert.match(provider, /classList\.contains\("hh-auth-locked"\)/);
  assert.doesNotMatch(provider, /setSession\s*\(/);
  assert.doesNotMatch(provider, /signOut\s*\(/);
  assert.match(billing, /Deno\.env\.get\("STRIPE_SECRET_KEY"\)/);
  assert.match(webhook, /Deno\.env\.get\("STRIPE_WEBHOOK_SIGNING_SECRET"\)/);
});

test("Stripe webhook remains signature-verified, idempotent and account-access synchronized", () => {
  assert.match(webhook, /constructEventAsync/);
  assert.match(webhook, /Stripe-Signature/);
  assert.match(webhook, /provider_event_id/);
  assert.match(webhook, /23505/);
  assert.match(webhook, /provider_updated_at/);
  assert.match(webhook, /membership_source\s*=|patch\.membership_source/);
  assert.match(webhook, /subscription_status/);
});

test("October 1 recognizes webhook-synchronized paid access before browser Stripe refresh settles", () => {
  const base = {
    accountRole: "user",
    membershipTier: "business",
    effectiveMembershipTier: "business",
    membershipSource: "subscription",
    storedMembershipSource: "subscription",
    subscriptionStatus: "active",
    maxActiveAnimals: null,
    features: { animalRecords: true }
  };
  const original = {
    getAccount: () => ({ ...base }),
    activeAnimalCount: () => 0,
    showJuniorLimit() {}
  };
  const document = {
    documentElement: { dataset: {} },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {}
  };
  const window = { document, HerdHarborMembership: original, HerdHarborSubscriptionEngine: { getState: () => ({ status: "not_configured", plan: null }) } };
  window.window = window;
  const context = vm.createContext({
    window,
    document,
    CustomEvent: class CustomEvent { constructor(name, options) { this.type = name; this.detail = options?.detail; } },
    Date,
    Set,
    Object,
    Array,
    String,
    Number,
    Math,
    JSON,
    structuredClone,
    console
  });
  vm.runInContext(launch, context, { filename: "subscription-launch-v1.8.1.js" });
  const resolved = window.HerdHarborSubscriptionLaunch.__test.resolveAccount(new Date("2026-10-01T00:00:01-04:00"));
  assert.equal(resolved.effectiveMembershipTier, "business");
  assert.equal(resolved.membershipSource, "subscription");
  assert.equal(resolved.subscriptionStatus, "active");
});

test("auth-settled Stripe launch bridge performs one bounded post-login provider refresh without owning auth", () => {
  assert.match(bridge, /MAX_ATTEMPTS\s*=\s*40/);
  assert.match(bridge, /INTERVAL_MS\s*=\s*250/);
  assert.match(bridge, /HerdHarborCloud\?\.getSession/);
  assert.match(bridge, /classList\.contains\("hh-auth-locked"\)/);
  assert.match(bridge, /provider === "stripe"/);
  assert.match(bridge, /\.refresh\?\.\(\{ force: true \}\)/);
  assert.match(bridge, /refreshedUserId/);
  assert.doesNotMatch(bridge, /setSession\s*\(/);
  assert.doesNotMatch(bridge, /signOut\s*\(/);
  assert.doesNotMatch(bridge, /createClient\s*\(/);
});

test("Founder and Member checkout are monthly-only with Founder restricted to eligible accounts", () => {
  assert.match(provider, /founder:[\s\S]*month:\s*799[\s\S]*year:\s*11000/);
  assert.match(provider, /member:[\s\S]*month:\s*1499[\s\S]*year:\s*15000/);
  assert.match(provider, /business:[\s\S]*month:\s*4999[\s\S]*year:\s*55000/);
  assert.match(provider, /let selectedInterval = "month"/);
  assert.match(provider, /billingInterval:\s*\["founder", "member"\]\.includes\(planId\) \? "month" : selectedInterval/);
  assert.doesNotMatch(provider, /data-hh-stripe-interval="year"/);
  assert.match(provider, /Member is currently offered month-to-month at \$14\.99\/month/);
  assert.match(memberUi, /hh-subscription-interval-switcher/);
  assert.match(referralPolicy, /data-hh-plan="founder"/);
  assert.match(referralPolicy, /founderEligible/);
  assert.match(referralPolicy, /Coming Soon/);
});

test("v1.8.3 web runtime loads carried-forward v1.8.1 referral policy before Stripe provider and preserves safe launch order", () => {
  const referralIndex = build.indexOf("subscription-referral-policy-v1.8.1.js?v=3");
  const policyIndex = build.indexOf("subscription-launch-v1.8.1.js?v=3");
  const engineIndex = build.indexOf("subscription-engine-v1.8.0.js?v=5");
  const providerIndex = build.indexOf("subscription-stripe-provider-v1.8.0.js?v=3");
  const bridgeIndex = build.indexOf("subscription-stripe-launch-bridge-v1.8.1.js?v=1");
  assert.ok(referralIndex >= 0 && providerIndex > referralIndex);
  assert.ok(policyIndex >= 0 && engineIndex > policyIndex && providerIndex > engineIndex && bridgeIndex > providerIndex);
  assert.match(build, /version:\s*"2\.0\.5"/);
});

test("PWA keeps referral, admin-credit and Stripe subscription assets network-first", () => {
  assert.match(sw, /herdharbor-shell-v2\.0\.5-release-1/);
  for (const asset of [
    "subscription-referral-policy-v1.8.1.js",
    "subscription-admin-credits-v1.8.1.js",
    "subscription-member-ui-v1.8.0.css",
    "subscription-tab-visibility-v1.8.0.js",
    "subscription-header-copy-v1.8.0.js",
    "subscription-stripe-provider-v1.8.0.js",
    "subscription-stripe-launch-bridge-v1.8.1.js"
  ]) assert.match(sw, new RegExp(asset.replaceAll(".", "\\.")));
  assert.match(sw, /NETWORK_FIRST_PATHS/);
});


test("Member checkout preserves remaining trial time and deduplicates repeated server requests", () => {
  assert.match(billing, /billing_cycle_anchor:\s*trialEndUnix/);
  assert.match(billing, /proration_behavior:\s*"none"/);
  assert.match(billing, /checkoutIdempotencyKey/);
  assert.match(billing, /idempotencyKey:\s*checkoutIdempotencyKey/);
  assert.match(billing, /herdharbor_initial_trial_end:\s*trial\.endsAt/);
});

test("client checkout is single-flight and failure leaves current access unchanged", () => {
  assert.match(provider, /if \(checkoutState === "pending"\) return/);
  assert.match(provider, /checkoutState = "pending"/);
  assert.match(provider, /checkoutState = "error"/);
  assert.match(provider, /Your current access is unchanged/);
  assert.match(provider, /Checkout was canceled/);
});

test("ended adult Stripe access falls to Free Adult rather than Junior", () => {
  assert.match(webhook, /accessStatus\(context\.userId, "free_adult", context\.planId\)/);
  assert.match(webhook, /eventType:\s*"free_adult_fallback"/);
  assert.match(webhook, /fallbackPlan:\s*"free_adult"/);
  const deletedStart = webhook.indexOf('event.type === "customer.subscription.deleted"');
  const deletedEnd = webhook.indexOf('} else if (event.type === "checkout.session.completed")', deletedStart);
  const deletedBlock = webhook.slice(deletedStart, deletedEnd);
  assert.doesNotMatch(deletedBlock, /eventType:\s*"junior_fallback"/);
});

test("payment failure remains recoverable paid access instead of destructive downgrade", () => {
  assert.match(webhook, /invoice\.payment_failed/);
  assert.match(webhook, /status:\s*"past_due"/);
  assert.match(provider, /"past_due"/);
  assert.match(launch, /ACTIVE_PAID_STATUSES = new Set\(\["active", "trialing", "past_due"/);
});

test("updated launch and provider assets remain cache-busted under the 2.0.0 release", () => {
  assert.match(build, /subscription-launch-v1\.8\.1\.js\?v=3/);
  assert.match(build, /subscription-stripe-provider-v1\.8\.0\.js\?v=3/);
  assert.match(sw, /\.\/subscription-launch-v1\.8\.1\.js\?v=3/);
  assert.match(sw, /\.\/subscription-stripe-provider-v1\.8\.0\.js\?v=3/);
  assert.match(build, /version:\s*"2\.0\.5"/);
  assert.match(sw, /herdharbor-shell-v2\.0\.5-release-1/);
});

test("stale billing responses are fenced across identity changes",()=>{
  assert.match(provider,/const owner = sessionUserId\(\), generation = billingGeneration/);
  assert.match(provider,/owner !== sessionUserId\(\) \|\| generation !== billingGeneration/);
  assert.match(provider,/herdharbor:auth-boundary/);
});
