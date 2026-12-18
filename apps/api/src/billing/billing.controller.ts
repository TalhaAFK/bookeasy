import { Controller, Get, Headers, HttpCode, Post, Req, type RawBodyRequest } from '@nestjs/common';
import { ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type {
  BillingDto,
  BillingRedirectDto,
  PaymentRedirectDto,
  PaymentsAccountDto,
} from '@bookeasy/shared';
import type { Request } from 'express';
import { Public } from '../auth/auth.decorators';
import {
  BusinessScoped,
  CurrentBusiness,
  Roles,
  type BusinessContext,
} from '../businesses/business-access.guard';
import { BillingService } from './billing.service';
import { CustomerPayments } from './customer-payments.service';

/** The owner's billing page. Staff can't see or change what the business pays. */
@ApiTags('billing')
@BusinessScoped()
@Roles('OWNER')
@Controller('businesses/:businessId/billing')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get()
  get(@CurrentBusiness() ctx: BusinessContext): Promise<BillingDto> {
    return this.billing.get(ctx.businessId);
  }

  /** Returns the URL of the payment page to send the browser to. */
  @Post('checkout')
  @HttpCode(200)
  checkout(@CurrentBusiness() ctx: BusinessContext): Promise<BillingRedirectDto> {
    return this.billing.checkout(ctx.businessId, ctx.userId);
  }

  /** Returns the URL of the billing portal (card, invoices, cancel). */
  @Post('portal')
  @HttpCode(200)
  portal(@CurrentBusiness() ctx: BusinessContext): Promise<BillingRedirectDto> {
    return this.billing.portal(ctx.businessId);
  }

  /** Re-reads the subscription from the payment provider (after returning from checkout). */
  @Post('refresh')
  @HttpCode(200)
  refresh(@CurrentBusiness() ctx: BusinessContext): Promise<BillingDto> {
    return this.billing.refresh(ctx.businessId);
  }
}

/** The business's payment account, which customers' card payments are paid out to. */
@ApiTags('payments')
@BusinessScoped()
@Roles('OWNER')
@Controller('businesses/:businessId/payments')
export class PaymentsAccountController {
  constructor(private readonly payments: CustomerPayments) {}

  /** Returns the provider's onboarding page for the business's payment account. */
  @Post('connect')
  @HttpCode(200)
  connect(@CurrentBusiness() ctx: BusinessContext): Promise<PaymentRedirectDto> {
    return this.payments.connect(ctx.businessId, ctx.userId);
  }

  /** Re-reads the account from the provider (after onboarding). */
  @Post('refresh')
  @HttpCode(200)
  refresh(@CurrentBusiness() ctx: BusinessContext): Promise<PaymentsAccountDto> {
    return this.payments.refreshAccount(ctx.businessId);
  }
}

/** Stripe's calls. Authenticated by their signature, so no login and no rate limit. */
@Controller('webhooks')
export class StripeWebhookController {
  constructor(private readonly billing: BillingService) {}

  @Public()
  @SkipThrottle()
  @ApiExcludeEndpoint()
  @Post('stripe')
  @HttpCode(200)
  async stripe(
    @Req() req: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature: string | undefined,
  ): Promise<{ received: true }> {
    await this.billing.handleWebhook(req.rawBody, signature);
    return { received: true };
  }
}
