import { TEST_CARDS } from './cards.ts';
import type { Sandbox } from './sandbox.ts';
import type {
  AccountLink,
  CheckoutSession,
  Customer,
  EventRecord,
  PortalSession,
  Subscription,
} from './store.ts';

/** Escapes text for HTML. */
export function esc(value: string | number | null | undefined): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const money = (minor: number, currency: string) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format(
    minor / 100,
  );
const date = (unix: number | null | undefined) =>
  unix
    ? new Date(unix * 1000).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : '—';
const dateTime = (unix: number) =>
  new Date(unix * 1000).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

const CSS = `
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1f2937;background:#f5f6f8}
a{color:#4338ca}header{background:#1e1b4b;color:#fff;padding:14px 24px;display:flex;gap:16px;align-items:center;flex-wrap:wrap}
header strong{font-size:17px}header .pill{background:#facc15;color:#1e1b4b;border-radius:999px;padding:2px 10px;font-size:12px;font-weight:700}
header nav{display:flex;gap:14px;margin-left:auto;flex-wrap:wrap}header nav a{color:#c7d2fe;text-decoration:none}header nav a:hover{color:#fff}
main{max-width:1180px;margin:0 auto;padding:24px}h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:32px 0 10px}
.muted{color:#6b7280}.small{font-size:13px}.card{background:#fff;border:1px solid #e5e7eb;border-radius:10px;padding:18px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin-top:16px}.stat b{display:block;font-size:22px}
table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #e5e7eb;border-radius:10px;overflow:hidden;font-size:14px}
th,td{text-align:left;padding:9px 12px;border-bottom:1px solid #f0f1f3;vertical-align:top}th{background:#f9fafb;font-weight:600;color:#4b5563;font-size:13px}
code{font:12.5px ui-monospace,SFMono-Regular,Menlo,monospace;background:#f3f4f6;padding:1px 5px;border-radius:4px;word-break:break-all}
.badge{display:inline-block;border-radius:999px;padding:1px 9px;font-size:12px;font-weight:600;background:#e5e7eb;color:#374151}
.ok{background:#dcfce7;color:#166534}.bad{background:#fee2e2;color:#991b1b}.warn{background:#fef3c7;color:#92400e}.info{background:#e0e7ff;color:#3730a3}
button,.button{font:inherit;font-size:14px;border:1px solid #d1d5db;background:#fff;border-radius:7px;padding:6px 12px;cursor:pointer;color:#1f2937;text-decoration:none;display:inline-block}
button:hover,.button:hover{background:#f3f4f6}button.primary,.button.primary{background:#4338ca;border-color:#4338ca;color:#fff}button.primary:hover{background:#3730a3}
button.danger{color:#b91c1c}form.inline{display:inline}.actions{display:flex;gap:6px;flex-wrap:wrap}
details summary{cursor:pointer;color:#4338ca}pre{white-space:pre-wrap;word-break:break-all;background:#0f172a;color:#e2e8f0;padding:12px;border-radius:8px;font-size:12px;max-height:420px;overflow:auto}
.empty{padding:18px;text-align:center;color:#6b7280;background:#fff;border:1px dashed #d1d5db;border-radius:10px}
.banner{background:#fef9c3;border:1px solid #fde047;color:#713f12;border-radius:10px;padding:10px 14px;margin-bottom:18px;font-size:14px}
.pay{display:grid;grid-template-columns:1fr 1fr;gap:0;min-height:calc(100vh - 58px)}@media(max-width:820px){.pay{grid-template-columns:1fr}}
.pay .summary{background:#eef2ff;padding:48px 40px}.pay .form{background:#fff;padding:48px 40px}
.price{font-size:36px;font-weight:700;margin:6px 0}label{display:block;font-size:13px;font-weight:600;color:#374151;margin:14px 0 5px}
input{width:100%;font:inherit;padding:10px 12px;border:1px solid #d1d5db;border-radius:7px;background:#fff}input:focus{outline:2px solid #6366f1;border-color:#6366f1}
input[readonly]{background:#f3f4f6}.row{display:grid;grid-template-columns:1fr 1fr;gap:12px}.error{color:#b91c1c;font-size:13px;margin-top:6px}
.form button.primary{width:100%;padding:12px;margin-top:22px;font-size:16px}.cards td{padding:6px 10px}
`;

function layout(
  title: string,
  body: string,
  options: { nav?: boolean; refresh?: number } = {},
): string {
  const nav = options.nav
    ? `<nav><a href="/#payments">Payments</a><a href="/#checkouts">Open checkouts</a><a href="/#accounts">Businesses</a><a href="/#subscriptions">Subscriptions</a><a href="/#customers">Customers</a><a href="/#events">Webhooks</a><a href="/#cards">Test cards</a><a href="/#setup">Setup</a></nav>`
    : '';
  // The dashboard reloads by itself when something changes (a payment, a webhook delivery).
  const live =
    options.refresh !== undefined
      ? `<script>let v=${options.refresh};setInterval(async()=>{try{const r=await fetch('/sandbox/version');const n=(await r.json()).version;if(n!==v&&!document.querySelector('details[open]'))location.reload();v=n}catch{}},2000)</script>`
      : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Payments sandbox</title><style>${CSS}</style></head><body>
<header><strong>BookEasy payments sandbox</strong><span class="pill">TEST MODE · NO REAL MONEY</span>${nav}</header>
${body}${live}</body></html>`;
}

function statusBadge(status: string): string {
  const tone =
    status === 'succeeded' || status === 'active' || status === 'paid' || status === 'complete'
      ? 'ok'
      : status === 'failed' || status === 'canceled'
        ? 'bad'
        : status === 'past_due' || status === 'open'
          ? 'warn'
          : 'info';
  return `<span class="badge ${tone}">${esc(status.replace('_', ' '))}</span>`;
}

function customerLabel(sandbox: Sandbox, id: string | null, email?: string | null): string {
  if (!id) return email ? esc(email) : '<span class="muted">Guest</span>';
  const c = sandbox.state.customers[id];
  if (!c) return `<code>${esc(id)}</code>`;
  return `${esc(c.name ?? c.email ?? id)}<div class="muted small">${esc(c.email ?? '')}</div>`;
}

/** Who received the money: BookEasy itself (plans) or a business (customers paying for bookings). */
function payee(sandbox: Sandbox, destination: string | null | undefined): string {
  if (!destination) return '<span class="muted small">BookEasy</span>';
  const account = sandbox.state.accounts[destination];
  return `${esc(account?.business_profile.name ?? 'Business')}<div class="muted small"><code>${esc(destination)}</code></div>`;
}

function deliveryBadge(record: EventRecord): string {
  const last = record.deliveries.at(-1);
  if (!last) return '<span class="badge info">sending…</span>';
  if (last.status && last.status < 300) return `<span class="badge ok">${last.status} OK</span>`;
  return `<span class="badge bad" title="${esc(last.error ?? '')}">${last.status ?? 'no answer'}${record.deliveries.length > 1 ? ` · try ${record.deliveries.length}` : ''}</span>`;
}

/** The dashboard: everything the sandbox has seen, newest first. */
export function dashboardPage(
  sandbox: Sandbox,
  setup: { apiUrl: string; webhookUrl: string; priceId: string },
): string {
  const s = sandbox.state;
  const charges = Object.values(s.charges).reverse();
  const subs = Object.values(s.subscriptions).reverse();
  const customers = Object.values(s.customers).reverse();
  // Newest first. Records keep the order they were made in; times only have 1 s precision.
  const events = Object.values(s.events).reverse();
  const collected = charges.filter((c) => c.status === 'succeeded');
  const toBookEasy = collected.filter((c) => !c.destination && !c.refunded);
  const toBusinesses = collected.filter((c) => c.destination && !c.refunded);
  const refunded = collected.filter((c) => c.refunded);
  const currency = sandbox.config.prices[0]?.currency ?? 'usd';
  const accounts = Object.values(s.accounts).reverse();
  const openCheckouts = Object.values(s.checkoutSessions)
    .filter((x) => x.status === 'open' && x.mode === 'payment')
    .reverse();
  // Customers pay businesses in the business's currency; one total per currency.
  const totals = (list: typeof charges) => {
    const by = new Map<string, number>();
    for (const c of list) by.set(c.currency, (by.get(c.currency) ?? 0) + c.amount);
    return by.size
      ? [...by].map(([cur, minor]) => money(minor, cur)).join(' + ')
      : money(0, currency);
  };
  const failedHooks = events.filter((e) => {
    const last = e.deliveries.at(-1);
    return last && !(last.status && last.status < 300);
  }).length;

  const paymentsTable = charges.length
    ? `<table><tr><th>Amount</th><th>Status</th><th>Description</th><th>Paid by</th><th>Paid to</th><th>Card</th><th>Date</th></tr>${charges
        .map((c) => {
          const pi = c.payment_intent ? s.paymentIntents[c.payment_intent] : undefined;
          const session = pi
            ? Object.values(s.checkoutSessions).find((x) => x.payment_intent === pi.id)
            : undefined;
          return `<tr><td><b>${money(c.amount, c.currency)}</b></td><td>${statusBadge(c.status)}${c.refunded ? ' <span class="badge info">refunded</span>' : ''}${c.failure_message ? `<div class="small" style="color:#991b1b">${esc(c.failure_message)}</div>` : ''}</td>
<td>${esc(c.description)}<div class="muted small"><code>${esc(c.id)}</code></div></td><td>${customerLabel(sandbox, c.customer, session?.customer_email)}</td><td>${payee(sandbox, c.destination)}</td>
<td>${esc(c.card.brand)} •••• ${esc(c.card.last4)}</td><td class="small">${dateTime(c.created)}</td></tr>`;
        })
        .join('')}</table>`
    : '<div class="empty">No payments yet. Upgrade a business to Pro in BookEasy (Dashboard → Billing), or book and pay by card on a business that takes card payments.</div>';

  const checkoutsTable = openCheckouts.length
    ? `<table><tr><th>Payment</th><th>For</th><th>Paid to</th><th>Expires</th><th></th></tr>${openCheckouts
        .map((x) => {
          const plan = x.sandbox.kind === 'payment' ? x.sandbox : null;
          return `<tr><td><b>${money(x.amount_total, x.currency)}</b><div class="muted small"><code>${esc(x.id.slice(0, 24))}…</code></div></td>
<td>${esc(plan?.name ?? '')}<div class="muted small">${esc(x.customer_email ?? '')}</div></td><td>${payee(sandbox, plan?.destination)}</td>
<td class="small">${dateTime(x.expires_at)}</td>
<td><div class="actions"><a class="button" href="/checkout/${esc(x.id)}">Open</a><form class="inline" method="post" action="/sandbox/checkouts/${esc(x.id)}/expire"><button title="Pretend the customer never paid: BookEasy releases the time slot">Expire now</button></form></div></td></tr>`;
        })
        .join('')}</table>`
    : '<div class="empty">No checkouts waiting. When a customer chooses to pay by card, their checkout waits here until they pay or it expires.</div>';

  const accountsTable = accounts.length
    ? `<table><tr><th>Business</th><th>Status</th><th>Received</th><th>Created</th><th></th></tr>${accounts
        .map((a) => {
          const paid = collected.filter((c) => c.destination === a.id && !c.refunded);
          return `<tr><td>${esc(a.business_profile.name ?? '—')}<div class="muted small">${esc(a.email ?? '')} · <code>${esc(a.id)}</code></div></td>
<td>${a.charges_enabled ? '<span class="badge ok">taking payments</span>' : a.details_submitted ? '<span class="badge bad">disabled</span>' : '<span class="badge warn">onboarding not finished</span>'}</td>
<td>${paid.length ? totals(paid) : '—'}<div class="muted small">${paid.length} payment${paid.length === 1 ? '' : 's'}</div></td>
<td class="small">${dateTime(a.created)}</td>
<td>${a.charges_enabled ? `<form class="inline" method="post" action="/sandbox/accounts/${esc(a.id)}/disable" onsubmit="return confirm('Stop this business taking card payments? BookEasy turns card payments off for it.')"><button class="danger">Disable</button></form>` : ''}</td></tr>`;
        })
        .join('')}</table>`
    : '<div class="empty">No business has set up card payments yet. In BookEasy: Dashboard → Settings → Card payments.</div>';

  const subsTable = subs.length
    ? `<table><tr><th>Customer</th><th>Plan</th><th>Status</th><th>Current period</th><th>Card</th><th>Actions</th></tr>${subs
        .map((sub) => {
          const item = sub.items.data[0];
          const pm = sub.default_payment_method
            ? s.paymentMethods[sub.default_payment_method]
            : undefined;
          const ending =
            sub.cancel_at_period_end && sub.status !== 'canceled'
              ? '<div class="small" style="color:#92400e">Cancels at period end</div>'
              : '';
          const actions =
            sub.status === 'canceled'
              ? `<span class="muted small">Ended ${date(sub.ended_at)}</span>`
              : `<div class="actions"><form class="inline" method="post" action="/sandbox/subscriptions/${esc(sub.id)}/renew"><button title="Pretend the period is over: charge the card for the next one (or end it, if set to cancel)">Simulate renewal</button></form>
<form class="inline" method="post" action="/sandbox/subscriptions/${esc(sub.id)}/cancel" onsubmit="return confirm('End this subscription now?')"><button class="danger">Cancel now</button></form></div>`;
          return `<tr><td>${customerLabel(sandbox, sub.customer)}<div class="muted small"><code>${esc(sub.id)}</code></div></td>
<td>${esc(item?.price.nickname ?? '')}<div class="muted small">${item ? money(item.price.unit_amount, item.price.currency) : ''} / month</div></td>
<td>${statusBadge(sub.status)}${ending}</td><td class="small">${item ? `${date(item.current_period_start)} → ${date(item.current_period_end)}` : '—'}</td>
<td class="small">${pm ? `${esc(pm.card.brand)} •••• ${esc(pm.card.last4)}` : '—'}</td><td>${actions}</td></tr>`;
        })
        .join('')}</table>`
    : '<div class="empty">No subscriptions yet.</div>';

  const customersTable = customers.length
    ? `<table><tr><th>Customer</th><th>Id</th><th>Metadata</th><th>Created</th></tr>${customers
        .map(
          (
            c,
          ) => `<tr><td>${esc(c.name ?? '—')}<div class="muted small">${esc(c.email ?? '')}</div></td><td><code>${esc(c.id)}</code></td>
<td class="small">${
            Object.entries(c.metadata)
              .map(([k, v]) => `<code>${esc(k)}=${esc(v)}</code>`)
              .join(' ') || '—'
          }</td><td class="small">${dateTime(c.created)}</td></tr>`,
        )
        .join('')}</table>`
    : '<div class="empty">No customers yet. BookEasy creates one per business the first time its owner clicks Upgrade.</div>';

  const eventsTable = events.length
    ? `<table><tr><th>Event</th><th>Delivery to BookEasy</th><th>Sent</th><th></th></tr>${events
        .slice(0, 200)
        .map(
          (
            r,
          ) => `<tr><td><code>${esc(r.event.type)}</code><div class="muted small"><code>${esc(r.event.id)}</code></div>
<details><summary class="small">Payload</summary><pre>${esc(JSON.stringify(r.event, null, 2))}</pre>${r.deliveries
            .map(
              (d) =>
                `<div class="small muted">${dateTime(d.at)}: ${d.status ?? 'no answer'} in ${d.ms} ms${d.error ? ` — ${esc(d.error)}` : ''}</div>`,
            )
            .join('')}</details></td>
<td>${deliveryBadge(r)}</td><td class="small">${dateTime(r.event.created)}</td>
<td><form class="inline" method="post" action="/sandbox/events/${esc(r.event.id)}/resend"><button>Resend</button></form></td></tr>`,
        )
        .join('')}</table>`
    : '<div class="empty">No events yet.</div>';

  const body = `<main>
<h1>Payments</h1><p class="muted">A local stand-in for Stripe. BookEasy talks to it with the real Stripe SDK; checkout, the billing portal and these records are simulated, and no card is ever charged.</p>
<div class="stats">
<div class="card stat"><span class="muted small">BookEasy plans</span><b>${totals(toBookEasy)}</b><span class="small muted">${toBookEasy.length} payment${toBookEasy.length === 1 ? '' : 's'}</span></div>
<div class="card stat"><span class="muted small">Customers → businesses</span><b>${totals(toBusinesses)}</b><span class="small muted">${toBusinesses.length} payment${toBusinesses.length === 1 ? '' : 's'} · ${refunded.length} refunded</span></div>
<div class="card stat"><span class="muted small">Active subscriptions</span><b>${subs.filter((x) => x.status === 'active').length}</b><span class="small muted">${subs.filter((x) => x.status === 'past_due').length} past due</span></div>
<div class="card stat"><span class="muted small">Failed payments</span><b>${charges.length - collected.length}</b></div>
<div class="card stat"><span class="muted small">Webhook problems</span><b>${failedHooks}</b><span class="small muted">of ${events.length} events</span></div>
</div>
<h2 id="payments">Payments</h2>${paymentsTable}
<h2 id="checkouts">Open checkouts</h2><p class="muted small">Card payments customers started but haven't finished. BookEasy holds the time slot until the checkout is paid or expires (30 minutes).</p>${checkoutsTable}
<h2 id="accounts">Businesses (connected accounts)</h2><p class="muted small">Each business that takes card payments has its own account; customers' payments go to it, not to BookEasy (Stripe Connect).</p>${accountsTable}
<h2 id="subscriptions">Subscriptions</h2>
<p class="muted small">"Simulate renewal" jumps to the end of the billing period: the card is charged for the next month (or the subscription ends, if the owner cancelled). With card •••• 0341 renewals fail: the first failure makes it past due, the second ends it.</p>${subsTable}
<h2 id="customers">Customers</h2>${customersTable}
<h2 id="events">Webhook events</h2><p class="muted small">Sent to <code>${esc(setup.webhookUrl)}</code>, signed like Stripe's. Failed deliveries are retried after 2 s, 10 s, 30 s and 2 min.</p>${eventsTable}
<h2 id="cards">Test cards</h2>${testCardsTable()}
<h2 id="setup">Setup</h2>
<div class="card small"><p style="margin-top:0">BookEasy's <code>.env</code> points the Stripe SDK here:</p>
<pre>STRIPE_API_URL=${esc(setup.apiUrl)}
STRIPE_SECRET_KEY=sk_test_… (any test key works here)
STRIPE_PRICE_PRO=${esc(setup.priceId)}</pre>
<p>To use real Stripe, empty <code>STRIPE_API_URL</code> and put your Stripe test or live keys in the other variables; see the README's Billing section.</p>
<form method="post" action="/sandbox/reset" onsubmit="return confirm('Delete every customer, subscription and payment in the sandbox? BookEasy keeps its own records; businesses on Pro stay on Pro until you change them.')"><button class="danger">Reset sandbox</button></form></div>
</main>`;
  return layout('Dashboard', body, { nav: true, refresh: s.version });
}

export function testCardsTable(): string {
  return `<table class="cards"><tr><th>Card number</th><th>What happens</th></tr>${TEST_CARDS.map(
    (c) =>
      `<tr><td><code>${c.number.replace(/(\d{4})(?=\d)/g, '$1 ')}</code></td><td>${esc(c.label)}</td></tr>`,
  ).join(
    '',
  )}<tr><td colspan="2" class="muted small">Any future expiry date (e.g. 12/34) and any 3-digit CVC.</td></tr></table>`;
}

export interface CheckoutForm {
  email?: string;
  name?: string;
  number?: string;
  expiry?: string;
  cvc?: string;
}

export function checkoutPage(
  sandbox: Sandbox,
  session: CheckoutSession,
  form: CheckoutForm = {},
  error?: { field: string; message: string },
): string {
  const customer: Customer | undefined = session.customer
    ? sandbox.state.customers[session.customer]
    : undefined;
  if (session.status !== 'open') {
    const body = `<main><div class="card"><h1>${session.status === 'complete' ? 'Already paid' : 'This checkout has expired'}</h1>
<p class="muted">${session.status === 'complete' ? 'This payment went through.' : 'Start again from BookEasy.'}</p>
<a class="button primary" href="${esc(session.status === 'complete' ? session.success_url : (session.cancel_url ?? '/'))}">Back to BookEasy</a></div></main>`;
    return layout('Checkout', body);
  }
  const err = (field: string) =>
    error?.field === field ? `<div class="error" role="alert">${esc(error.message)}</div>` : '';
  const email = customer?.email ?? form.email ?? session.customer_email ?? '';
  const amount = money(session.amount_total, session.currency);

  let summary: string;
  let button: string;
  let terms: string;
  if (session.sandbox.kind === 'payment') {
    const destination = session.sandbox.destination
      ? sandbox.state.accounts[session.sandbox.destination]
      : undefined;
    const business = destination?.business_profile.name ?? 'the business';
    summary = `<p class="muted" style="margin-top:28px">Pay ${esc(business)}</p>
<div class="price">${amount}</div>
<p>${esc(session.sandbox.name)}</p>
<p class="muted small">Your booking is held until ${esc(dateTime(session.expires_at))}. If it's cancelled in time, the payment is refunded to this card.</p>`;
    button = `Pay ${amount}`;
    terms = `You'll be charged ${amount} once (not really: this is the sandbox).`;
  } else {
    const price = sandbox.price(session.sandbox.priceId);
    summary = `<p class="muted" style="margin-top:28px">Subscribe to ${esc(price.nickname)}</p>
<div class="price">${amount} <span class="muted" style="font-size:16px;font-weight:400">per month</span></div>
<p class="muted small">Unlimited online bookings and staff. Renews monthly; cancel any time in the billing portal.</p>`;
    button = 'Subscribe';
    terms = `By subscribing you agree to be charged ${amount} every month until you cancel (not really: this is the sandbox).`;
  }

  const body = `<div class="pay"><section class="summary">
${session.cancel_url ? `<a href="${esc(session.cancel_url)}" class="small">← Back to BookEasy</a>` : ''}
${summary}
<h2>Test cards</h2>${testCardsTable()}
</section><section class="form"><h1>Pay with card</h1>
<div class="banner">Sandbox checkout. Use a test card from the list; nothing is charged.</div>
${err('form')}
<form method="post" novalidate>
<label for="email">Email</label><input id="email" name="email" type="email" autocomplete="email" value="${esc(email)}" ${customer?.email ? 'readonly' : 'required'}>${err('email')}
<label for="number">Card number</label><input id="number" name="number" inputmode="numeric" autocomplete="cc-number" placeholder="4242 4242 4242 4242" value="${esc(form.number ?? '')}" required>${err('number')}
<div class="row"><div><label for="expiry">Expiry (MM / YY)</label><input id="expiry" name="expiry" autocomplete="cc-exp" placeholder="12 / 34" value="${esc(form.expiry ?? '')}" required>${err('expiry')}</div>
<div><label for="cvc">CVC</label><input id="cvc" name="cvc" inputmode="numeric" autocomplete="cc-csc" placeholder="123" value="${esc(form.cvc ?? '')}" required>${err('cvc')}</div></div>
<label for="name">Name on card</label><input id="name" name="name" autocomplete="cc-name" value="${esc(form.name ?? customer?.name ?? '')}">
<button class="primary" type="submit">${esc(button)}</button>
<p class="muted small" style="text-align:center">${esc(terms)}</p>
</form></section></div>`;
  return layout('Checkout', body);
}

/** The simulated Stripe Connect onboarding a business goes through to take card payments. */
export function onboardingPage(sandbox: Sandbox, link: AccountLink): string {
  const account = sandbox.account(link.account);
  const body = `<main style="max-width:620px"><div class="card">
<h1>Set up payments for ${esc(account.business_profile.name ?? 'your business')}</h1>
<p class="muted">With real Stripe, this is where the business enters its legal details and bank account so customers' card payments can be paid out to it. In the sandbox, confirm the details below and you're done.</p>
<div class="banner">Sandbox onboarding: no identity checks, no bank details, nothing is paid out.</div>
<form method="post">
<label for="name">Business name</label><input id="name" name="name" value="${esc(account.business_profile.name ?? '')}" required>
<label for="email">Email for payment notices</label><input id="email" name="email" type="email" value="${esc(account.email ?? '')}">
<p><button class="primary" type="submit" style="width:100%;padding:12px;margin-top:12px">Agree and finish setup</button></p>
</form>
<p class="small"><a href="${esc(link.refresh_url)}">Not now, back to BookEasy</a></p>
</div></main>`;
  return layout('Set up payments', body);
}

export function portalPage(
  sandbox: Sandbox,
  session: PortalSession,
  notice?: { tone: 'ok' | 'bad'; message: string },
  form: CheckoutForm = {},
): string {
  const s = sandbox.state;
  const customer = sandbox.customer(session.customer);
  const subs = Object.values(s.subscriptions)
    .filter((x) => x.customer === customer.id)
    .sort((a, b) => b.created - a.created);
  const current: Subscription | undefined = subs.find((x) => x.status !== 'canceled') ?? subs[0];
  const pm = customer.invoice_settings.default_payment_method
    ? s.paymentMethods[customer.invoice_settings.default_payment_method]
    : undefined;
  const invoices = Object.values(s.invoices)
    .filter((i) => i.customer === customer.id)
    .sort((a, b) => b.created - a.created);
  const item = current?.items.data[0];
  const back = session.return_url
    ? `<a class="button" href="${esc(session.return_url)}">← Return to BookEasy</a>`
    : '';

  let plan = '<p class="muted">No subscription.</p>';
  if (current && item) {
    const live = current.status !== 'canceled';
    const line =
      current.status === 'canceled'
        ? `Ended on ${date(current.ended_at)}.`
        : current.cancel_at_period_end
          ? `Cancels on ${date(item.current_period_end)}. You keep Pro until then.`
          : current.status === 'past_due'
            ? 'Your last payment failed. Update your card to keep your plan.'
            : `Renews on ${date(item.current_period_end)}.`;
    const action = !live
      ? ''
      : current.cancel_at_period_end
        ? `<form method="post" action="/portal/${esc(session.id)}/resume"><button class="primary">Don't cancel</button></form>`
        : `<form method="post" action="/portal/${esc(session.id)}/cancel" onsubmit="return confirm('Cancel your plan at the end of this billing period?')"><button class="danger">Cancel plan</button></form>`;
    plan = `<p style="margin:0"><b>${esc(item.price.nickname)}</b> · ${money(item.price.unit_amount, item.price.currency)} per month ${statusBadge(current.status)}</p>
<p class="muted">${line}</p>${action}`;
  }

  const body = `<main style="max-width:760px">${back}
<h1 style="margin-top:18px">Billing</h1><p class="muted">${esc(customer.name ?? '')} · ${esc(customer.email ?? '')}</p>
${notice ? `<div class="banner" style="${notice.tone === 'ok' ? 'background:#dcfce7;border-color:#86efac;color:#14532d' : ''}">${esc(notice.message)}</div>` : ''}
<h2>Current plan</h2><div class="card">${plan}</div>
<h2>Payment method</h2><div class="card">${pm ? `<p style="margin-top:0">${esc(pm.card.brand)} •••• ${esc(pm.card.last4)} · expires ${pm.card.exp_month}/${pm.card.exp_year}</p>` : '<p class="muted" style="margin-top:0">No card on file.</p>'}
<details ${form.number ? 'open' : ''}><summary>Update card</summary>
<form method="post" action="/portal/${esc(session.id)}/card" novalidate>
<label for="number">Card number</label><input id="number" name="number" inputmode="numeric" placeholder="4242 4242 4242 4242" value="${esc(form.number ?? '')}">
<div class="row"><div><label for="expiry">Expiry (MM / YY)</label><input id="expiry" name="expiry" placeholder="12 / 34" value="${esc(form.expiry ?? '')}"></div>
<div><label for="cvc">CVC</label><input id="cvc" name="cvc" placeholder="123" value="${esc(form.cvc ?? '')}"></div></div>
<p><button class="primary" type="submit">Save card</button></p></form>
${testCardsTable()}</details></div>
<h2>Invoices</h2>${
    invoices.length
      ? `<table><tr><th>Date</th><th>Number</th><th>Amount</th><th>Status</th></tr>${invoices
          .map(
            (i) =>
              `<tr><td>${date(i.created)}</td><td><code>${esc(i.number)}</code></td><td>${money(i.amount_due, i.currency)}</td><td>${statusBadge(i.status)}</td></tr>`,
          )
          .join('')}</table>`
      : '<div class="empty">No invoices.</div>'
  }
</main>`;
  return layout('Billing portal', body);
}

export function notFoundPage(message: string): string {
  return layout(
    'Not found',
    `<main><div class="card"><h1>Not found</h1><p class="muted">${esc(message)}</p><a href="/">Payments dashboard</a></div></main>`,
  );
}
