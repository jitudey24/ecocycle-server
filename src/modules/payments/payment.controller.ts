import { NextFunction, Request, Response } from 'express';
import { AuthenticatedRequest } from '../../middlewares/auth.middleware.js';
import { ApiResponse } from '../../utils/ApiResponse.js';
import * as paymentService from './payment.service.js';
import {
  validateAdminPaymentsQuery,
  validateCreateCheckoutSessionBody,
  validateListPaymentsQuery,
} from './payment.validation.js';

export const createCheckoutSessionHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { user } = req as AuthenticatedRequest;
    const { requestId } = validateCreateCheckoutSessionBody(
      (req.body ?? {}) as Record<string, unknown>
    );
    const result = await paymentService.createStripeCheckoutSession(
      user,
      requestId
    );

    res
      .status(201)
      .json(
        new ApiResponse(
          201,
          result,
          'Stripe Checkout session created successfully.'
        )
      );
  } catch (error) {
    next(error);
  }
};

export const stripeWebhookHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const signature = req.headers['stripe-signature'];
    const signatureHeader = Array.isArray(signature)
      ? signature[0]
      : signature;

    const isRawBuffer = Buffer.isBuffer(req.body);
    const payloadBytes = isRawBuffer ? (req.body as Buffer).length : 0;

    console.info(
      `[Stripe Webhook] Incoming POST /api/v1/payments/webhook (isRawBuffer=${isRawBuffer}, bytes=${payloadBytes}, hasSignature=${Boolean(signatureHeader)})`
    );

    const result = await paymentService.handleStripeWebhook(
      req.body as Buffer,
      signatureHeader
    );

    console.info(
      `[Stripe Webhook] Completed eventType=${result.eventType} duplicate=${Boolean(result.duplicate)}`
    );

    res.status(200).json(result);
  } catch (error) {
    console.error(
      '[Stripe Webhook] Error handling webhook:',
      error instanceof Error ? error.message : 'Unknown error'
    );
    next(error);
  }
};

export const cancelCheckoutSessionHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { user } = req as AuthenticatedRequest;
    const result = await paymentService.cancelCheckoutSession(
      user.id,
      String(req.params.sessionId)
    );

    res
      .status(200)
      .json(
        new ApiResponse(200, result, 'Checkout session status updated.')
      );
  } catch (error) {
    next(error);
  }
};

export const listCustomerPaymentsHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { user } = req as AuthenticatedRequest;
    const query = validateListPaymentsQuery(
      (req.query ?? {}) as Record<string, unknown>
    );
    const payments = await paymentService.listCustomerPayments(
      user.id,
      query
    );

    res
      .status(200)
      .json(
        new ApiResponse(
          200,
          { payments },
          'Payment history retrieved successfully.'
        )
      );
  } catch (error) {
    next(error);
  }
};

export const getCustomerPaymentByIdHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { user } = req as AuthenticatedRequest;
    const payment = await paymentService.getCustomerPaymentById(
      user.id,
      String(req.params.id)
    );

    res
      .status(200)
      .json(
        new ApiResponse(
          200,
          { payment },
          'Payment details retrieved successfully.'
        )
      );
  } catch (error) {
    next(error);
  }
};

export const getCustomerRequestPaymentStatusHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { user } = req as AuthenticatedRequest;
    const sessionId =
      typeof req.query.session_id === 'string' && req.query.session_id.trim()
        ? req.query.session_id.trim()
        : undefined;

    const statusResult = await paymentService.getCustomerRequestPaymentStatus(
      user.id,
      String(req.params.requestId),
      sessionId
    );

    res
      .status(200)
      .json(
        new ApiResponse(
          200,
          statusResult,
          'Request payment status retrieved successfully.'
        )
      );
  } catch (error) {
    next(error);
  }
};

export const listAdminPaymentsHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const query = validateAdminPaymentsQuery(
      (req.query ?? {}) as Record<string, unknown>
    );
    const result = await paymentService.listAdminPayments(query);

    res
      .status(200)
      .json(
        new ApiResponse(
          200,
          { payments: result.payments, pagination: result.pagination },
          'Payments retrieved successfully.'
        )
      );
  } catch (error) {
    next(error);
  }
};
