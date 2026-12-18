import { createHmac } from 'node:crypto';
import type { EventRecord, Store } from './store.ts';

const RETRY_DELAYS_MS = [2_000, 10_000, 30_000, 120_000];

/**
 * Sends events to the app's webhook endpoint the way Stripe does: JSON body, and a
 * `Stripe-Signature: t=<time>,v1=<HMAC-SHA256 of "<time>.<body>">` header made with the
 * endpoint's signing secret, so the app verifies them with the Stripe SDK unchanged.
 * Deliveries go out in order; a failed one is retried a few times, like Stripe (faster).
 */
export class WebhookSender {
  private queue: Promise<void> = Promise.resolve();
  private readonly timers = new Set<NodeJS.Timeout>();
  private readonly store: Store;
  readonly url: string;
  private readonly secret: string;

  constructor(store: Store, url: string, secret: string) {
    this.store = store;
    this.url = url;
    this.secret = secret;
  }

  send(record: EventRecord, attempt = 0): void {
    this.queue = this.queue.then(() => this.deliver(record, attempt));
  }

  /** Resolves when everything queued so far has been attempted once. */
  idle(): Promise<void> {
    return this.queue;
  }

  stop(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
  }

  sign(payload: string, timestamp = Math.floor(Date.now() / 1000)): string {
    const signature = createHmac('sha256', this.secret)
      .update(`${timestamp}.${payload}`)
      .digest('hex');
    return `t=${timestamp},v1=${signature}`;
  }

  private async deliver(record: EventRecord, attempt: number): Promise<void> {
    const payload = JSON.stringify(record.event, null, 2);
    const started = Date.now();
    let status: number | null = null;
    let error: string | null = null;
    try {
      const response = await fetch(this.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'stripe-signature': this.sign(payload),
          'user-agent': 'BookEasy-Pay-Sandbox/1.0 (like Stripe/1.0)',
        },
        body: payload,
        signal: AbortSignal.timeout(10_000),
      });
      status = response.status;
      if (!response.ok) error = (await response.text()).slice(0, 300);
    } catch (cause) {
      error =
        cause instanceof Error
          ? cause.cause instanceof Error
            ? cause.cause.message
            : cause.message
          : String(cause);
    }
    this.store.change(() => {
      record.deliveries.push({
        at: Math.floor(started / 1000),
        status,
        error,
        ms: Date.now() - started,
      });
      record.event.pending_webhooks = error ? 1 : 0;
    });
    const delay = RETRY_DELAYS_MS[attempt];
    if (error && delay !== undefined) {
      const timer = setTimeout(() => {
        this.timers.delete(timer);
        this.send(record, attempt + 1);
      }, delay);
      timer.unref();
      this.timers.add(timer);
    }
  }
}
