import type { IncomingMessage } from 'node:http';
import { decodeForm, list, metadata, obj, str, type FormObject } from './form.ts';
import { publicView, StripeError, type Sandbox } from './sandbox.ts';
import { now } from './store.ts';

export interface ApiResponse {
  status: number;
  body: unknown;
}

const IDEMPOTENCY_TTL_S = 24 * 3600;

/**
 * The slice of Stripe's REST API (https://docs.stripe.com/api) that BookEasy uses, with the
 * same paths, form-encoded parameters, JSON objects and error format, so the official Stripe
 * SDK can be pointed at it. Unknown paths get Stripe's own "Unrecognized request URL" error.
 */
export function handleApi(
  sandbox: Sandbox,
  req: IncomingMessage,
  url: URL,
  rawBody: string,
): ApiResponse {
  const auth = req.headers.authorization ?? '';
  if (!/^Bearer sk_(test|sandbox)_\S+$/.test(auth)) {
    return error(
      new StripeError(
        401,
        'Invalid API Key provided. The sandbox accepts any test key (sk_test_…).',
        {
          type: 'invalid_request_error',
        },
      ),
    );
  }

  const method = req.method ?? 'GET';
  const idempotencyKey = method === 'POST' ? req.headers['idempotency-key'] : undefined;
  const replayKey = typeof idempotencyKey === 'string' ? `${url.pathname} ${idempotencyKey}` : null;
  const replay = replayKey ? sandbox.state.idempotency[replayKey] : undefined;
  if (replay && replay.at > now() - IDEMPOTENCY_TTL_S)
    return { status: replay.status, body: replay.body };

  const params =
    method === 'GET' || method === 'DELETE' ? decodeForm(url.search.slice(1)) : decodeForm(rawBody);
  let response: ApiResponse;
  try {
    response = { status: 200, body: route(sandbox, method, url.pathname, params) };
  } catch (cause) {
    response = error(
      cause instanceof StripeError
        ? cause
        : new StripeError(500, String(cause), { type: 'api_error' }),
    );
  }
  if (replayKey && response.status < 500) {
    sandbox.store.change((state) => {
      state.idempotency[replayKey] = { ...response, at: now() };
    });
  }
  return response;
}

function route(sandbox: Sandbox, method: string, path: string, params: FormObject): unknown {
  const rest = path.split('/').filter(Boolean).slice(1); // '/v1/customers/cus_1' → ['customers', 'cus_1']
  let resource = rest.shift() ?? '';
  // Namespaced resources: /v1/checkout/sessions, /v1/billing_portal/sessions
  if (resource === 'checkout' || resource === 'billing_portal')
    resource += `/${rest.shift() ?? ''}`;
  const [id, action] = rest;
  const key = `${method} ${resource}${id ? '/:id' : ''}${action ? `/${action}` : ''}`;
  switch (key) {
    case 'POST customers':
      return sandbox.createCustomer({
        email: str(params.email),
        name: str(params.name),
        metadata: metadata(params.metadata),
      });
    case 'GET customers/:id':
      return sandbox.customer(id!);

    case 'GET prices':
      return listOf('/v1/prices', sandbox.config.prices);
    case 'GET prices/:id':
      return sandbox.price(id!);

    case 'POST checkout/sessions':
      return publicView(createCheckout(sandbox, params));
    case 'GET checkout/sessions/:id':
      return publicView(sandbox.checkoutSession(id!));
    case 'POST checkout/sessions/:id/expire':
      return publicView(sandbox.expireCheckout(id!));

    case 'POST accounts':
      return sandbox.createAccount({
        email: str(params.email),
        name: str(obj(params.business_profile).name),
        metadata: metadata(params.metadata),
      });
    case 'GET accounts/:id':
      return sandbox.account(id!);
    case 'POST account_links': {
      const account = str(params.account);
      const returnUrl = str(params.return_url);
      const refreshUrl = str(params.refresh_url);
      if (!account) throw required('account');
      if (!returnUrl) throw required('return_url');
      if (!refreshUrl) throw required('refresh_url');
      return sandbox.createAccountLink({ account, returnUrl, refreshUrl });
    }

    case 'GET payment_intents/:id':
      return sandbox.paymentIntent(id!);
    case 'POST refunds': {
      const paymentIntent = str(params.payment_intent);
      if (!paymentIntent) throw required('payment_intent');
      if (str(params.amount)) {
        throw new StripeError(400, 'The sandbox only does full refunds; leave out amount.', {
          param: 'amount',
        });
      }
      return sandbox.createRefund({
        paymentIntent,
        reason: str(params.reason),
        metadata: metadata(params.metadata),
      });
    }
    case 'POST billing_portal/sessions': {
      const customer = str(params.customer);
      if (!customer) throw required('customer');
      return sandbox.createPortalSession({ customer, returnUrl: str(params.return_url) });
    }

    case 'GET subscriptions': {
      const customer = str(params.customer);
      // Like Stripe: without a status, ended subscriptions are left out.
      const status = str(params.status);
      const limit = Math.min(Number(str(params.limit) ?? 10) || 10, 100);
      const subs = Object.values(sandbox.state.subscriptions)
        .filter((s) => !customer || s.customer === customer)
        .filter((s) =>
          status === undefined ? s.status !== 'canceled' : status === 'all' || s.status === status,
        )
        .sort((a, b) => b.created - a.created || (b.id > a.id ? 1 : -1));
      return listOf('/v1/subscriptions', subs.slice(0, limit), subs.length > limit);
    }
    case 'GET subscriptions/:id':
      return sandbox.subscription(id!);
    case 'POST subscriptions/:id': {
      const cancel = str(params.cancel_at_period_end);
      if (cancel === undefined) return sandbox.subscription(id!);
      return sandbox.setCancelAtPeriodEnd(id!, cancel === 'true');
    }
    case 'DELETE subscriptions/:id':
      return sandbox.cancelNow(id!);

    case 'GET invoices': {
      const customer = str(params.customer);
      const invoices = Object.values(sandbox.state.invoices)
        .filter((i) => !customer || i.customer === customer)
        .sort((a, b) => b.created - a.created);
      return listOf('/v1/invoices', invoices);
    }
    case 'GET events/:id': {
      const record = sandbox.state.events[id!];
      if (!record) throw StripeError.missing('event', id!);
      return record.event;
    }
  }
  throw new StripeError(
    404,
    `Unrecognized request URL (${method}: ${path}). The payments sandbox only implements the parts of the Stripe API that BookEasy uses.`,
  );
}

function createCheckout(sandbox: Sandbox, params: FormObject) {
  const mode = str(params.mode);
  if (mode === 'payment') return createPaymentCheckout(sandbox, params);
  if (mode !== 'subscription') {
    throw new StripeError(400, 'The sandbox supports mode=subscription and mode=payment.', {
      param: 'mode',
    });
  }
  const item = obj(list(params.line_items)[0]);
  const priceId = str(item.price);
  if (!priceId) throw required('line_items[0][price]');
  const successUrl = str(params.success_url);
  if (!successUrl) throw required('success_url');
  return sandbox.createCheckoutSession({
    customer: str(params.customer),
    customerEmail: str(params.customer_email),
    clientReferenceId: str(params.client_reference_id),
    priceId,
    successUrl,
    cancelUrl: str(params.cancel_url),
    metadata: metadata(params.metadata),
    subscriptionMetadata: metadata(obj(params.subscription_data).metadata),
  });
}

/** One line item with inline price_data, as BookEasy sends for a booking. */
function createPaymentCheckout(sandbox: Sandbox, params: FormObject) {
  const items = list(params.line_items);
  if (items.length !== 1) {
    throw new StripeError(400, 'The sandbox supports exactly one line item in payment mode.', {
      param: 'line_items',
    });
  }
  const item = obj(items[0]);
  const priceData = obj(item.price_data);
  const currency = str(priceData.currency);
  const amount = Number(str(priceData.unit_amount));
  const name = str(obj(priceData.product_data).name);
  if (!currency) throw required('line_items[0][price_data][currency]');
  if (!Number.isInteger(amount) || amount < 1) {
    throw new StripeError(400, 'unit_amount must be a positive whole number of minor units.', {
      param: 'line_items[0][price_data][unit_amount]',
    });
  }
  if (!name) throw required('line_items[0][price_data][product_data][name]');
  const quantity = Number(str(item.quantity) ?? 1);
  const successUrl = str(params.success_url);
  if (!successUrl) throw required('success_url');
  const intent = obj(params.payment_intent_data);
  const expiresAt = str(params.expires_at);
  return sandbox.createPaymentCheckout({
    customerEmail: str(params.customer_email),
    name,
    amount: amount * (Number.isInteger(quantity) && quantity > 0 ? quantity : 1),
    currency: currency.toLowerCase(),
    destination: str(obj(intent.transfer_data).destination),
    paymentMetadata: metadata(intent.metadata),
    metadata: metadata(params.metadata),
    successUrl,
    cancelUrl: str(params.cancel_url),
    expiresAt: expiresAt ? Number(expiresAt) : undefined,
  });
}

function listOf(url: string, data: unknown[], hasMore = false) {
  return { object: 'list', data, has_more: hasMore, url };
}

function required(param: string): StripeError {
  return new StripeError(400, `Missing required param: ${param}.`, {
    code: 'parameter_missing',
    param,
  });
}

function error(e: StripeError): ApiResponse {
  return {
    status: e.status,
    body: {
      error: {
        type: e.type,
        message: e.message,
        ...(e.code ? { code: e.code } : {}),
        ...(e.param ? { param: e.param } : {}),
      },
    },
  };
}
