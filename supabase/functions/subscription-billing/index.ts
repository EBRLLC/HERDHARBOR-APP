import { createClient } from "npm:@supabase/supabase-js@2.111.0";
import Stripe from "https://esm.sh/stripe@18?target=denonext";
import { deliverSubscriptionNotification } from "../_shared/subscription-email.ts";
import { HARD_LAUNCH_AT, trialSnapshot } from "../_shared/subscription-trial.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8"
};
const FOUNDER_MONTH = { priceId: "price_1ULUrdGlRukEX5RKGGNnLYR5", cents: 799 };
const MEMBER_MONTH = { priceId: "price_1UCOjrGlRukEX5RK9my06yUP", cents: 1499 };
const FREE_ADULT_MAX_ACTIVE_ANIMALS = 5;
const ACTIVE_SUBSCRIPTION = new Set(["active", "trialing", "past_due"]);

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: CORS });
const text = (value: unknown, max = 120) => typeof value === "string" ? value.trim().slice(0, max) : "";
const asInt = (value: unknown) => Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : 0;
const normalize = (value: unknown) => String(value ?? "").trim().toLowerCase();

function safeReturnOrigin(value: unknown) {
  const raw = text(value, 500);
  try {
    const url = new URL(raw);
    const hostname = url.hostname.toLowerCase();
    const local = url.protocol === "http:" && (hostname === "localhost" || hostname === "127.0.0.1");
    const herdHarbor = url.protocol === "https:" && (hostname === "herdharbor.com" || hostname.endsWith(".herdharbor.com"));
    if (!local && !herdHarbor) return null;
    return `${url.origin}${url.pathname}`.replace(/\/$/, "");
  } catch {
    return null;
  }
}

type AuthUser = { id: string; email?: string | null; created_at?: string | null };

async function queueNotification(
  admin: ReturnType<typeof createClient>,
  input: { userId: string; subscriptionId?: string | null; eventType: string; dedupeKey: string; payload?: Record<string, unknown>; notBefore?: string }
) {
  const { data: inserted, error } = await admin.from("subscription_notification_outbox").insert({
    user_id: input.userId,
    subscription_id: input.subscriptionId || null,
    event_type: input.eventType,
    dedupe_key: input.dedupeKey,
    payload: input.payload || {},
    not_before: input.notBefore || new Date().toISOString()
  }).select("id").maybeSingle();
  if (error && error.code !== "23505") throw error;

  let outboxId = inserted?.id || null;
  if (!outboxId && error?.code === "23505") {
    const { data: existing, error: existingError } = await admin
      .from("subscription_notification_outbox")
      .select("id")
      .eq("dedupe_key", input.dedupeKey)
      .maybeSingle();
    if (existingError) throw existingError;
    outboxId = existing?.id || null;
  }

  if (outboxId) {
    try {
      await deliverSubscriptionNotification(admin, outboxId);
    } catch (deliveryError) {
      console.error("subscription-notification-delivery", input.eventType, outboxId, deliveryError);
    }
  }
  return outboxId;
}

async function creditSummary(admin: ReturnType<typeof createClient>, userId: string) {
  const { data, error } = await admin
    .from("subscription_credits")
    .select("quantity,status,credit_type,plan_id")
    .eq("user_id", userId)
    .eq("plan_id", "member");
  if (error) throw error;
  const rows = (data || []).filter((row) => row.credit_type === "free_month");
  const sum = (statuses: string[]) => rows
    .filter((row) => statuses.includes(String(row.status)))
    .reduce((total, row) => total + Math.max(0, Number(row.quantity || 0)), 0);
  return {
    available: sum(["available"]),
    reserved: sum(["reserved"]),
    applied: sum(["applied"]),
    remaining: sum(["available", "reserved"]),
    earned: sum(["available", "reserved", "applied"])
  };
}

async function buildSnapshot(admin: ReturnType<typeof createClient>, user: AuthUser) {
  const userId = user.id;
  const [subscriptionResult, referralResult, creditResult, paymentResult, codeResult, choiceResult, accessResult] = await Promise.all([
    admin.from("subscriptions").select("*").eq("user_id", userId).maybeSingle(),
    admin.from("subscription_referrals").select("status").eq("referrer_user_id", userId),
    admin.from("subscription_credits")
      .select("id,credit_type,quantity,status,source,reason,reserved_for_period_start,reserved_for_period_end")
      .eq("user_id", userId)
      .eq("plan_id", "member"),
    admin.from("subscription_payments").select("id,occurred_at,amount_cents,currency,status,description").eq("user_id", userId).order("occurred_at", { ascending: false }).limit(25),
    admin.from("referral_codes").select("code").eq("user_id", userId).maybeSingle(),
    admin.from("registration_choices").select("requested_plan").eq("user_id", userId).maybeSingle(),
    admin.from("account_access")
      .select("account_role,membership_tier,membership_source,account_status,override_expires_at,subscription_status")
      .eq("user_id", userId)
      .maybeSingle()
  ]);
  for (const result of [subscriptionResult, referralResult, creditResult, paymentResult, codeResult, choiceResult, accessResult]) {
    if (result.error) throw result.error;
  }

  let code = codeResult.data?.code || null;
  if (!code) {
    const ensured = await admin.rpc("ensure_referral_code", { target_user: userId });
    if (ensured.error) throw ensured.error;
    code = ensured.data || null;
  }

  const sub = subscriptionResult.data;
  // A missing profile is a repairable legacy condition, never an implicit paid entitlement.
  const access = accessResult.data || { account_role: "user", membership_tier: "free", membership_source: "default", account_status: "active", subscription_status: "free_adult" };
  const requestedPlan = normalize(choiceResult.data?.requested_plan);
  const role = normalize(access.account_role || "user");
  const storedTier = normalize(access.membership_tier || "member");
  const membershipSource = normalize(access.membership_source || "default");
  const referrals = referralResult.data || [];
  const credits = creditResult.data || [];
  const payments = paymentResult.data || [];
  const qualifiedReferrals = referrals.filter((row) => row.status === "qualified").length;
  const pendingReferrals = referrals.filter((row) => ["pending", "subscribed"].includes(String(row.status))).length;
  const free = credits.filter((row) => row.credit_type === "free_month");
  const sum = (statuses: string[]) => free.filter((row) => statuses.includes(String(row.status))).reduce((total, row) => total + Number(row.quantity || 0), 0);
  const reserved = free
    .filter((row) => row.status === "reserved")
    .sort((a, b) => String(a.reserved_for_period_start || "").localeCompare(String(b.reserved_for_period_start || "")))[0] || null;
  const trial = trialSnapshot(user);
  const liveProviderSubscription = Boolean(sub?.provider_subscription_id) && ACTIVE_SUBSCRIPTION.has(normalize(sub?.status));
  const founderEligible = membershipSource === "founder" || storedTier === "founder";
  const administrativeProtectedAccess = role === "owner"
    || role === "admin"
    || membershipSource === "manual_override";
  const juniorAccess = storedTier === "junior" || requestedPlan === "junior";

  const nextInvoice = sub?.current_period_end ? {
    date: sub.current_period_end,
    amountCents: reserved ? 0 : sub.price_cents,
    currency: sub.currency || "usd",
    reason: reserved ? (reserved.source === "referral_reward" ? "Referral Reward" : (reserved.reason || "Member month credit")) : null,
    creditId: reserved?.id || null
  } : null;

  let effectiveStatus = sub?.status || access.subscription_status || "not_configured";
  let effectivePlan = sub?.plan_id || null;
  let effectiveTrialEndsAt = sub?.trial_ends_at || null;
  let initialTrial = false;
  let freeAdult = false;
  let subscriptionRequired = false;
  let maxActiveAnimals: number | null = null;

  if (administrativeProtectedAccess && founderEligible && !liveProviderSubscription) {
    effectiveStatus = "founder";
    effectivePlan = "founder";
    effectiveTrialEndsAt = null;
  } else if (!liveProviderSubscription && !administrativeProtectedAccess && !juniorAccess && storedTier === "free" && requestedPlan !== "member") {
    effectiveStatus = "free_adult";
    effectivePlan = "free";
    effectiveTrialEndsAt = null;
    freeAdult = true;
    maxActiveAnimals = FREE_ADULT_MAX_ACTIVE_ANIMALS;
  } else if (!liveProviderSubscription && !administrativeProtectedAccess && !juniorAccess) {
    effectiveStatus = trial.active ? "trialing" : "free_adult";
    effectivePlan = founderEligible ? "founder" : "member";
    effectiveTrialEndsAt = trial.endsAt;
    initialTrial = trial.active;
    freeAdult = !trial.active;
    subscriptionRequired = false;
    maxActiveAnimals = freeAdult ? FREE_ADULT_MAX_ACTIVE_ANIMALS : null;
  } else if (juniorAccess && !liveProviderSubscription) {
    effectiveStatus = "free_junior";
    effectivePlan = "junior";
    effectiveTrialEndsAt = null;
    maxActiveAnimals = 5;
  }

  if (accessResult.data && String(access.subscription_status || "") !== String(effectiveStatus || "")) {
    const { error: accessStatusError } = await admin
      .from("account_access")
      .update({
        subscription_status: effectiveStatus,
        updated_at: new Date().toISOString()
      })
      .eq("user_id", userId);
    if (accessStatusError) throw accessStatusError;
  }

  const providerPriceCents = Number.isFinite(Number(sub?.price_cents))
    ? Number(sub?.price_cents)
    : null;
  const effectivePriceCents = freeAdult || effectivePlan === "junior"
    ? 0
    : liveProviderSubscription && providerPriceCents !== null
      ? providerPriceCents
      : effectivePlan === "founder"
        ? FOUNDER_MONTH.cents
        : effectivePlan === "member"
          ? MEMBER_MONTH.cents
          : null;

  return {
    status: effectiveStatus,
    plan: effectivePlan,
    billingInterval: sub?.billing_interval || "month",
    priceCents: effectivePriceCents,
    currency: sub?.currency || "usd",
    currentPeriodStart: liveProviderSubscription ? (sub?.current_period_start || null) : null,
    currentPeriodEnd: liveProviderSubscription ? (sub?.current_period_end || null) : null,
    trialEndsAt: effectiveTrialEndsAt,
    initialTrial,
    initialTrialStartsAt: trial.startsAt,
    initialTrialEndsAt: trial.endsAt,
    freeAdult,
    maxActiveAnimals,
    subscriptionRequired,
    hardLaunchAt: HARD_LAUNCH_AT,
    serverNow: new Date().toISOString(),
    cancelAtPeriodEnd: liveProviderSubscription && sub?.cancel_at_period_end === true,
    canceledAt: sub?.canceled_at || null,
    gracePeriodEndsAt: sub?.grace_period_ends_at || null,
    provider: sub?.provider || "stripe",
    providerCustomerId: sub?.provider_customer_id || null,
    providerSubscriptionId: sub?.provider_subscription_id || null,
    requestedPlan: choiceResult.data?.requested_plan || null,
    founderEligible,
    nextInvoice: liveProviderSubscription ? nextInvoice : null,
    referral: {
      code,
      successfulReferrals: qualifiedReferrals,
      qualifiedReferrals,
      pendingReferrals,
      progressToNextReward: qualifiedReferrals % 5,
      rewardEvery: 5,
      freeMonthsEarned: sum(["available", "reserved", "applied"]),
      freeMonthsUsed: sum(["applied"]),
      freeMonthsRemaining: sum(["available", "reserved"])
    },
    paymentHistory: payments.map((row) => ({
      id: row.id,
      createdAt: row.occurred_at,
      amountCents: row.amount_cents,
      currency: row.currency,
      status: row.status,
      description: row.description || "Subscription payment"
    })),
    refreshedAt: new Date().toISOString(),
    source: "stripe_backend"
  };
}

async function requireAdmin(admin: ReturnType<typeof createClient>, actorUserId: string) {
  const { data, error } = await admin
    .from("account_access")
    .select("account_role,account_status")
    .eq("user_id", actorUserId)
    .maybeSingle();
  if (error) throw error;
  const role = String(data?.account_role || "user").toLowerCase();
  if (!data || data.account_status !== "active" || !["owner", "admin"].includes(role)) {
    throw new Error("Owner or Admin access is required for subscription credits.");
  }
  return role;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
    if (!supabaseUrl || !serviceRoleKey) return json({ error: "Supabase service configuration is unavailable." }, 503);

    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
    if (!token) return json({ error: "Authentication is required." }, 401);
    const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await admin.auth.getUser(token);
    const user = authData?.user as AuthUser | undefined;
    if (authError || !user?.id || !user.created_at) return json({ error: "The authentication session is invalid or expired." }, 401);

    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const action = text(body.action, 40).toLowerCase();

    if (action === "snapshot") return json(await buildSnapshot(admin, user));

    if (action === "admin_credit_snapshot") {
      await requireAdmin(admin, user.id);
      const targetUserId = text(body.userId, 64);
      if (!targetUserId) return json({ error: "Choose a member account." }, 400);
      const { data: target, error: targetError } = await admin.from("account_access").select("user_id").eq("user_id", targetUserId).maybeSingle();
      if (targetError) throw targetError;
      if (!target?.user_id) return json({ error: "That member account was not found." }, 404);
      return json({ userId: targetUserId, ...(await creditSummary(admin, targetUserId)) });
    }

    if (action === "admin_credit") {
      const actorRole = await requireAdmin(admin, user.id);
      const targetUserId = text(body.userId, 64);
      const months = asInt(body.months);
      const reason = text(body.reason, 500);
      if (!targetUserId) return json({ error: "Choose a member account." }, 400);
      if (months < 1 || months > 60) return json({ error: "Add between 1 and 60 Member months at a time." }, 400);
      if (reason.length < 3) return json({ error: "Enter a short reason for this subscription credit." }, 400);

      const { data: target, error: targetError } = await admin.from("account_access").select("user_id").eq("user_id", targetUserId).maybeSingle();
      if (targetError) throw targetError;
      if (!target?.user_id) return json({ error: "That member account was not found." }, 404);

      const grantId = crypto.randomUUID();
      const rows = Array.from({ length: months }, (_, index) => ({
        user_id: targetUserId,
        plan_id: "member",
        credit_type: "free_month",
        quantity: 1,
        source: "admin",
        source_reference: `admin:${grantId}:${index + 1}`,
        status: "available",
        created_by: user.id,
        reason,
        metadata: { grant_id: grantId, grant_month: index + 1, grant_months: months, actor_role: actorRole }
      }));
      const { error: insertError } = await admin.from("subscription_credits").insert(rows);
      if (insertError) throw insertError;

      const summary = await creditSummary(admin, targetUserId);
      const { error: auditError } = await admin.from("admin_audit_log").insert({
        actor_user_id: user.id,
        target_user_id: targetUserId,
        action: "subscription_credit_added",
        reason: `${reason} · ${months} Member month${months === 1 ? "" : "s"} added`
      });
      if (auditError) throw auditError;

      await queueNotification(admin, {
        userId: targetUserId,
        eventType: "admin_credit_added",
        dedupeKey: `admin-credit:${grantId}`,
        payload: {
          monthsAdded: months,
          reason,
          freeMonthsRemaining: summary.remaining,
          plan: "member"
        }
      });
      return json({ ok: true, monthsAdded: months, ...summary });
    }

    if (!stripeKey) return json({ error: "Stripe is not activated yet." }, 503);
    const stripe = new Stripe(stripeKey);

    const { data: current, error: currentError } = await admin.from("subscriptions").select("*").eq("user_id", user.id).maybeSingle();
    if (currentError) throw currentError;

    if (action === "checkout") {
      const planId = text(body.planId, 20).toLowerCase();
      const billingInterval = text(body.billingInterval, 10).toLowerCase();
      if (planId === "business") return json({ error: "HerdHarbor Business is coming soon." }, 409);
      if (planId === "junior") return json({ error: "HerdHarbor Junior is free and does not use Stripe checkout." }, 400);
      if (!["founder", "member"].includes(planId) || billingInterval !== "month") {
        return json({ error: "HerdHarbor Founder is $7.99/month and Member is $14.99/month." }, 400);
      }

      const { data: checkoutAccess, error: checkoutAccessError } = await admin
        .from("account_access")
        .select("membership_tier,membership_source")
        .eq("user_id", user.id)
        .maybeSingle();
      if (checkoutAccessError) throw checkoutAccessError;
      const founderEligible = normalize(checkoutAccess?.membership_tier) === "founder"
        || normalize(checkoutAccess?.membership_source) === "founder";
      if (planId === "founder" && !founderEligible) {
        return json({ error: "Founder pricing is available only to accounts already granted Founder eligibility." }, 403);
      }

      if (ACTIVE_SUBSCRIPTION.has(String(current?.status || "")) && current?.provider_customer_id) {
        return json({ error: "This account already has a subscription. Use Manage billing instead." }, 409);
      }
      const origin = safeReturnOrigin(body.origin);
      if (!origin) return json({ error: "A valid HerdHarbor return URL is required." }, 400);

      const price = planId === "founder" ? FOUNDER_MONTH : MEMBER_MONTH;
      const trial = trialSnapshot(user);
      const trialEndUnix = Math.floor(new Date(trial.endsAt).getTime() / 1000);
      const nowUnix = Math.floor(Date.now() / 1000);
      const metadata = {
        herdharbor_user_id: user.id,
        herdharbor_plan: planId,
        herdharbor_interval: "month",
        herdharbor_initial_trial_end: trial.endsAt
      };
      const subscriptionData = {
        metadata,
        ...(trialEndUnix > nowUnix
          ? { billing_cycle_anchor: trialEndUnix, proration_behavior: "none" as const }
          : {})
      };

      const checkoutIdempotencyKey = [
        "herdharbor",
        `${planId}-checkout`,
        user.id,
        String(trialEndUnix)
      ].join(":");

      const session = await stripe.checkout.sessions.create({
        mode: "subscription",
        line_items: [{ price: price.priceId, quantity: 1 }],
        success_url: `${origin}?subscription=success&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}?subscription=canceled`,
        customer: current?.provider_customer_id || undefined,
        customer_email: current?.provider_customer_id ? undefined : user.email || undefined,
        client_reference_id: user.id,
        allow_promotion_codes: planId === "member",
        automatic_tax: { enabled: true },
        integration_identifier: "herdharbor_sub_qmtzrkpa",
        metadata,
        subscription_data: subscriptionData
      }, {
        idempotencyKey: checkoutIdempotencyKey
      });
      return json({
        url: session.url,
        plan: planId,
        priceCents: price.cents,
        billingStartsAt: trialEndUnix > nowUnix ? trial.endsAt : new Date().toISOString()
      });
    }

    if (!current?.provider_subscription_id && action !== "portal") return json({ error: "No Stripe subscription is connected to this account." }, 409);

    if (action === "portal") {
      if (!current?.provider_customer_id) return json({ error: "No Stripe customer is connected to this account." }, 409);
      const origin = safeReturnOrigin(body.origin);
      if (!origin) return json({ error: "A valid HerdHarbor return URL is required." }, 400);
      const portal = await stripe.billingPortal.sessions.create({ customer: current.provider_customer_id, return_url: origin });
      return json({ url: portal.url });
    }

    if (action === "cancel") {
      const sub = await stripe.subscriptions.update(current.provider_subscription_id, { cancel_at_period_end: true });
      await queueNotification(admin, {
        userId: user.id,
        subscriptionId: current.id,
        eventType: "subscription_canceled",
        dedupeKey: `cancel:${sub.id}:${sub.current_period_end}`,
        payload: {
          plan: current.plan_id || "member",
          accessEndsAt: sub.current_period_end ? new Date(sub.current_period_end * 1000).toISOString() : current.current_period_end,
          cancelAtPeriodEnd: true
        }
      });
      return json({ ok: true, cancelAtPeriodEnd: sub.cancel_at_period_end });
    }
    if (action === "reactivate") {
      const sub = await stripe.subscriptions.update(current.provider_subscription_id, { cancel_at_period_end: false });
      return json({ ok: true, cancelAtPeriodEnd: sub.cancel_at_period_end });
    }

    return json({ error: "Unsupported billing action." }, 400);
  } catch (error) {
    console.error("subscription-billing", error);
    return json({ error: error instanceof Error ? error.message : "The billing request could not be completed." }, 500);
  }
});