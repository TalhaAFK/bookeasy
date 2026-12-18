import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { checkoutPage, dashboardPage, notFoundPage, onboardingPage, portalPage } from './pages.ts';
import { Sandbox, StripeError } from './sandbox.ts';
import { handleApi } from './stripe-api.ts';
import { now, Store, type Price } from './store.ts';
import { WebhookSender } from './webhooks.ts';

export interface SandboxOptions {
  /** This server's address as browsers reach it, e.g. http://localhost:8026 */
  publicUrl: string;
  /** BookEasy's webhook endpoint. */
  webhookUrl: string;
  /** Must equal BookEasy's STRIPE_WEBHOOK_SECRET. */
  webhookSecret: string;
  /** The Pro price: its id must equal BookEasy's STRIPE_PRICE_PRO. */
  price: { id: string; amount: number; currency: string; name: string };
  /** JSON file to keep records across restarts; null keeps them in memory. */
  dataFile: string | null;
}

const MAX_BODY = 1_000_000;

const PORTAL_NOTICES: Record<string, string> = {
  cancelled: 'Your plan will be cancelled at the end of the billing period.',
  resumed: 'Your plan will continue.',
  card: 'Card saved.',
};

export function createSandbox(options: SandboxOptions): { server: Server; sandbox: Sandbox } {
  const store = new Store(options.dataFile);
  const webhooks = new WebhookSender(store, options.webhookUrl, options.webhookSecret);
  const price: Price = {
    id: options.price.id,
    object: 'price',
    active: true,
    currency: options.price.currency.toLowerCase(),
    unit_amount: options.price.amount,
    nickname: options.price.name,
    product: 'prod_bookeasy_pro',
    recurring: { interval: 'month', interval_count: 1 },
    type: 'recurring',
    livemode: false,
    created: now(),
    metadata: {},
  };
  const sandbox = new Sandbox(store, webhooks, { publicUrl: options.publicUrl, prices: [price] });
  const setup = { apiUrl: options.publicUrl, webhookUrl: options.webhookUrl, priceId: price.id };

  const server = createServer((req, res) => {
    readBody(req)
      .then((body) => handle(sandbox, setup, req, res, body))
      .catch((error: unknown) => {
        console.error(error);
        if (!res.headersSent) send(res, 500, 'text/plain', 'Sandbox error');
      });
  });
  // Stripe expires unpaid checkouts on its own; so does the sandbox (BookEasy then frees the slot).
  const expiry = setInterval(() => {
    try {
      sandbox.expireDue();
    } catch (error) {
      console.error(error);
    }
  }, 15_000);
  expiry.unref();
  server.on('close', () => {
    clearInterval(expiry);
    webhooks.stop();
  });
  return { server, sandbox };
}

function handle(
  sandbox: Sandbox,
  setup: { apiUrl: string; webhookUrl: string; priceId: string },
  req: IncomingMessage,
  res: ServerResponse,
  body: string,
): void {
  const url = new URL(req.url ?? '/', 'http://sandbox');
  const method = req.method ?? 'GET';
  const path = url.pathname.replace(/\/+$/, '') || '/';

  // --- Stripe's REST API, for the SDK.
  if (path.startsWith('/v1/')) {
    const { status, body: json } = handleApi(sandbox, req, url, body);
    res.setHeader('request-id', `req_sandbox_${Date.now()}`);
    send(res, status, 'application/json', JSON.stringify(json));
    return;
  }

  const form = Object.fromEntries(new URLSearchParams(body));
  const html = (status: number, page: string) =>
    send(res, status, 'text/html; charset=utf-8', page);
  const redirect = (to: string) => {
    res.writeHead(303, { location: to });
    res.end();
  };

  try {
    // --- Dashboard
    if (path === '/' && method === 'GET') return html(200, dashboardPage(sandbox, setup));
    if (path === '/sandbox/version')
      return send(res, 200, 'application/json', JSON.stringify({ version: sandbox.state.version }));
    if (path === '/sandbox/state' && method === 'GET') {
      return send(
        res,
        200,
        'application/json',
        JSON.stringify({ ...sandbox.state, idempotency: undefined }),
      );
    }
    if (path === '/sandbox/reset' && method === 'POST') {
      sandbox.store.reset();
      return wantsJson(req) ? send(res, 200, 'application/json', '{"reset":true}') : redirect('/');
    }
    let m = /^\/sandbox\/subscriptions\/([\w-]+)\/(renew|cancel)$/.exec(path);
    if (m && method === 'POST') {
      if (m[2] === 'renew') sandbox.renew(m[1]!);
      else sandbox.cancelNow(m[1]!);
      return wantsJson(req)
        ? send(res, 200, 'application/json', JSON.stringify(sandbox.subscription(m[1]!)))
        : redirect('/#subscriptions');
    }
    m = /^\/sandbox\/checkouts\/([\w-]+)\/expire$/.exec(path);
    if (m && method === 'POST') {
      sandbox.expireCheckout(m[1]!);
      return wantsJson(req)
        ? send(res, 200, 'application/json', JSON.stringify(sandbox.checkoutSession(m[1]!)))
        : redirect('/#checkouts');
    }
    m = /^\/sandbox\/accounts\/([\w-]+)\/disable$/.exec(path);
    if (m && method === 'POST') {
      sandbox.disableAccount(m[1]!);
      return redirect('/#accounts');
    }
    m = /^\/sandbox\/events\/([\w-]+)\/resend$/.exec(path);
    if (m && method === 'POST') {
      sandbox.resend(m[1]!);
      return redirect('/#events');
    }

    // --- Hosted checkout page
    m = /^\/checkout\/([\w-]+)$/.exec(path);
    if (m) {
      const session = sandbox.checkoutSession(m[1]!);
      if (method === 'GET') return html(200, checkoutPage(sandbox, session));
      const result = sandbox.payCheckout(session.id, {
        email: form.email ?? '',
        name: form.name ?? '',
        number: form.number ?? '',
        expiry: form.expiry ?? '',
        cvc: form.cvc ?? '',
      });
      if (result.ok) return redirect(result.redirect);
      return html(402, checkoutPage(sandbox, session, form, result));
    }

    // --- Connect onboarding (a business setting up card payments)
    m = /^\/connect\/([\w-]+)$/.exec(path);
    if (m) {
      const link = sandbox.accountLink(m[1]!);
      const stored = sandbox.state.accountLinks[m[1]!];
      // Like Stripe: a used or expired link sends the business to refresh_url for a new one.
      if (!link) {
        return stored
          ? redirect(stored.refresh_url)
          : html(404, notFoundPage('This setup link is not valid. Start again from BookEasy.'));
      }
      if (method === 'GET') return html(200, onboardingPage(sandbox, link));
      return redirect(
        sandbox.completeOnboarding(link.id, { name: form.name ?? '', email: form.email ?? '' }),
      );
    }

    // --- Billing portal
    m = /^\/portal\/([\w-]+)(?:\/(cancel|resume|card))?$/.exec(path);
    if (m) {
      const session = sandbox.state.portalSessions[m[1]!];
      if (!session)
        return html(
          404,
          notFoundPage('This billing portal link is not valid. Open it again from BookEasy.'),
        );
      if (method === 'GET') {
        const notice = PORTAL_NOTICES[url.searchParams.get('notice') ?? ''];
        return html(
          200,
          portalPage(sandbox, session, notice ? { tone: 'ok', message: notice } : undefined),
        );
      }
      const sub = Object.values(sandbox.state.subscriptions)
        .filter((x) => x.customer === session.customer && x.status !== 'canceled')
        .sort((a, b) => b.created - a.created)[0];
      // Post, then redirect: reloading the page doesn't repeat the action.
      if (m[2] === 'cancel' && sub) {
        sandbox.setCancelAtPeriodEnd(sub.id, true);
        return redirect(`/portal/${session.id}?notice=cancelled`);
      }
      if (m[2] === 'resume' && sub) {
        sandbox.setCancelAtPeriodEnd(sub.id, false);
        return redirect(`/portal/${session.id}?notice=resumed`);
      }
      if (m[2] === 'card') {
        const card = { number: form.number ?? '', expiry: form.expiry ?? '', cvc: form.cvc ?? '' };
        const result = sandbox.updateCard(session.customer, card);
        return result.ok
          ? redirect(`/portal/${session.id}?notice=card`)
          : html(402, portalPage(sandbox, session, { tone: 'bad', message: result.message }, card));
      }
      return redirect(`/portal/${session.id}`);
    }
  } catch (error) {
    if (error instanceof StripeError) return html(error.status, notFoundPage(error.message));
    throw error;
  }

  html(404, notFoundPage(`Nothing at ${path}.`));
}

function wantsJson(req: IncomingMessage): boolean {
  return (req.headers.accept ?? '').includes('application/json');
}

function send(res: ServerResponse, status: number, type: string, body: string): void {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
