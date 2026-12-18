import { Global, Module } from '@nestjs/common';
import { BillingController, StripeWebhookController } from './billing.controller';
import { BillingService } from './billing.service';
import { PlanLimits } from './plan-limits.service';
import { stripeProvider } from './stripe.provider';

/** Plans, limits and Stripe. Global so booking and staff code can check the plan's limits. */
@Global()
@Module({
  controllers: [BillingController, StripeWebhookController],
  providers: [stripeProvider, BillingService, PlanLimits],
  exports: [PlanLimits],
})
export class BillingModule {}
