import { Router } from 'express';
import {
  cancelCheckoutSessionHandler,
  createCheckoutSessionHandler,
  getCustomerPaymentByIdHandler,
  getCustomerRequestPaymentStatusHandler,
  listAdminPaymentsHandler,
  listCustomerPaymentsHandler,
} from './payment.controller.js';

/**
 * Customer payment routes.
 * Mounted at /api/v1/payments behind requireAuth + requireRole('customer').
 * Note: POST /api/v1/payments/webhook is mounted directly in server.ts before express.json().
 */
export const paymentCustomerRoutes = Router();

paymentCustomerRoutes.post(
  '/create-checkout-session',
  createCheckoutSessionHandler
);
paymentCustomerRoutes.post(
  '/session/:sessionId/cancel',
  cancelCheckoutSessionHandler
);
paymentCustomerRoutes.get(
  '/request/:requestId/status',
  getCustomerRequestPaymentStatusHandler
);
paymentCustomerRoutes.get('/', listCustomerPaymentsHandler);
paymentCustomerRoutes.get('/:id', getCustomerPaymentByIdHandler);

/**
 * Admin payment routes (all payment attempts across all customers).
 * Mounted at /api/v1/admin/payments behind requireAuth + requireRole('admin')
 * in routes/admin.routes.ts.
 */
export const paymentAdminRoutes = Router();
paymentAdminRoutes.get('/', listAdminPaymentsHandler);
