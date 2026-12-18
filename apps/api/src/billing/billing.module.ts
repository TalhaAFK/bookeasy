import { Global, Module } from '@nestjs/common';
import {
  BillingController,
  PaymentsAccountController,
  StripeWebhookController,
} from './billing.controller';
import { BillingService } from './billing.service';
import { CustomerPayments } from './customer-payments.service';
import { PlanLimits } from './plan-limits.service';
import { stripeProvider } from './stripe.provider';

/**
 * Everything Stripe: the business's plan (BookEasy's own billing) and customers paying
 * businesses. Global so booking and staff code can check limits and take payments.
 */
@Global()
@Module({
  controllers: [BillingController, PaymentsAccountController, StripeWebhookController],
  providers: [stripeProvider, BillingService, PlanLimits, CustomerPayments],
  exports: [PlanLimits, CustomerPayments],
})
export class BillingModule {}
