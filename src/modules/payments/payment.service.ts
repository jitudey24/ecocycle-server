import { Filter, ObjectId } from 'mongodb';
import Stripe from 'stripe';
import { env } from '../../config/env.js';
import { stripe } from '../../config/stripe.js';
import { AuthUser } from '../../middlewares/auth.middleware.js';
import { ApiError } from '../../utils/ApiError.js';
import {
  buildPaginationMeta,
  escapeRegex,
  PaginationMeta,
} from '../../utils/pagination.js';
import {
  notifyManySafely,
  type CreateNotificationInput,
} from '../notifications/notification.service.js';
import { getUsersCollection } from '../operators/operator.model.js';
import {
  getPickupRequestsCollection,
  PaymentStatus,
  PickupRequestDocument,
  PickupRequestTimelineEntry,
} from '../pickup-requests/pickup-request.model.js';
import {
  getPaymentsCollection,
  PaymentDocument,
  PaymentDTO,
  toPaymentDTO,
} from './payment.model.js';
import {
  AdminPaymentsQueryInput,
  ListPaymentsQueryInput,
} from './payment.validation.js';

const ZERO_DECIMAL_CURRENCIES = new Set([
  'bif',
  'clp',
  'djf',
  'gnf',
  'jpy',
  'kmf',
  'krw',
  'mga',
  'pyg',
  'rwf',
  'ugx',
  'vnd',
  'vuv',
  'xaf',
  'xof',
  'xpf',
]);

let paymentIndexesEnsured = false;

export const ensurePaymentIndexes = async (): Promise<void> => {
  if (paymentIndexesEnsured) return;
  const paymentsCol = getPaymentsCollection();

  await Promise.all([
    paymentsCol.createIndex(
      { stripeCheckoutSessionId: 1 },
      { unique: true, name: 'uniq_stripe_session_id' }
    ),
    paymentsCol.createIndex(
      { requestId: 1 },
      {
        unique: true,
        partialFilterExpression: { status: 'PAID' },
        name: 'uniq_paid_request_id',
      }
    ),
    paymentsCol.createIndex(
      { transactionId: 1 },
      {
        unique: true,
        partialFilterExpression: { transactionId: { $type: 'string' } },
        name: 'uniq_transaction_id',
      }
    ),
    paymentsCol.createIndex(
      { customerId: 1, createdAt: -1 },
      { name: 'idx_customer_created_at' }
    ),
  ]);

  paymentIndexesEnsured = true;
};

const roundUsd = (value: number): number => {
  return Math.round((value + Number.EPSILON) * 100) / 100;
};

export const toMinorCurrencyUnits = (
  amount: number,
  currency: string
): number => {
  const normalized = currency.trim().toLowerCase();
  if (ZERO_DECIMAL_CURRENCIES.has(normalized)) {
    return Math.round(amount);
  }
  return Math.round((amount + Number.EPSILON) * 100);
};

const parseObjectId = (id: string, label = 'ID'): ObjectId => {
  if (!ObjectId.isValid(id)) {
    throw new ApiError(400, `Invalid ${label}.`);
  }
  return new ObjectId(id);
};

const validateRequestForPayment = (
  doc: PickupRequestDocument,
  customerId: string
): number => {
  if (doc.customerId !== customerId) {
    throw new ApiError(
      403,
      'You do not have permission to pay for this collection request.'
    );
  }

  if (doc.paymentStatus === 'PAID' || doc.status === 'PAID') {
    throw new ApiError(409, 'This collection request has already been paid.');
  }

  if (doc.status !== 'AWAITING_PAYMENT') {
    throw new ApiError(
      400,
      `Payment is not available when request status is "${doc.status}". Final fee must be confirmed first.`
    );
  }

  if (!doc.collection || !doc.finalFeeDetails) {
    throw new ApiError(
      400,
      'Cannot initiate payment because actual collection records or final fee details are missing.'
    );
  }

  if (
    typeof doc.finalFee !== 'number' ||
    !Number.isFinite(doc.finalFee) ||
    doc.finalFee <= 0
  ) {
    throw new ApiError(
      400,
      'Cannot initiate payment because the final collection fee must be greater than zero.'
    );
  }

  if (!Array.isArray(doc.items) || doc.items.length === 0) {
    throw new ApiError(400, 'Pickup request has no valid waste categories.');
  }

  let recomputedTotal = 0;
  for (const item of doc.items) {
    if (
      typeof item.actualWeightKg !== 'number' ||
      !Number.isFinite(item.actualWeightKg) ||
      item.actualWeightKg < 0
    ) {
      throw new ApiError(
        400,
        `Actual collected weight is missing or invalid for "${item.categoryName}".`
      );
    }

    if (
      typeof item.pricePerKg !== 'number' ||
      !Number.isFinite(item.pricePerKg) ||
      item.pricePerKg < 0
    ) {
      throw new ApiError(
        400,
        `Saved category price is missing or invalid for "${item.categoryName}".`
      );
    }

    const subtotal = roundUsd(item.actualWeightKg * item.pricePerKg);
    recomputedTotal = roundUsd(recomputedTotal + subtotal);
  }

  const savedFinalFee = roundUsd(doc.finalFee);
  if (Math.abs(recomputedTotal - savedFinalFee) > 0.01) {
    throw new ApiError(
      400,
      'Saved final fee does not match actual collected quantities and unit prices.'
    );
  }

  return savedFinalFee;
};

export interface CheckoutSessionResult {
  checkoutUrl: string;
  paymentId: string;
  sessionId: string;
  amount: number;
  currency: string;
}

/**
 * Strips Stripe credential material (API keys, webhook secrets) from text
 * before it is written to server logs, so diagnostics stay useful without
 * ever exposing secret keys.
 */
const redactStripeSecrets = (text: string): string =>
  text
    .replace(
      /\b(?:sk|rk|pk)(?:_(?:live|test))?_[A-Za-z0-9]+/g,
      '[REDACTED_STRIPE_KEY]'
    )
    .replace(/\bwhsec_[A-Za-z0-9]+/g, '[REDACTED_WEBHOOK_SECRET]');

export const createStripeCheckoutSession = async (
  customerUser: AuthUser,
  requestId: string
): Promise<CheckoutSessionResult> => {
  await ensurePaymentIndexes();

  const reqObjId = parseObjectId(requestId, 'pickup request ID');
  const requestsCol = getPickupRequestsCollection();
  const paymentsCol = getPaymentsCollection();

  const reqDoc = await requestsCol.findOne({ _id: reqObjId });
  if (!reqDoc) {
    throw new ApiError(404, 'Pickup request not found.');
  }

  const expectedAmount = validateRequestForPayment(reqDoc, customerUser.id);

  const existingPaidPayment = await paymentsCol.findOne({
    requestId,
    status: 'PAID',
  });
  if (existingPaidPayment) {
    throw new ApiError(
      409,
      'A verified payment has already been completed for this request.'
    );
  }

  const currency = env.STRIPE_CURRENCY || 'usd';
  const amountInMinorUnits = toMinorCurrencyUnits(expectedAmount, currency);

  if (amountInMinorUnits <= 0) {
    throw new ApiError(400, 'Calculated Stripe payment amount must be positive.');
  }

  const paymentObjectId = new ObjectId();
  const paymentId = paymentObjectId.toHexString();

  const successUrl = `${env.CLIENT_URL}/dashboard/payments/success?requestId=${requestId}&session_id={CHECKOUT_SESSION_ID}`;
  const cancelUrl = `${env.CLIENT_URL}/dashboard/payments/cancel?requestId=${requestId}&session_id={CHECKOUT_SESSION_ID}`;

  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    client_reference_id: requestId,
    customer_email: customerUser.email,
    line_items: [
      {
        price_data: {
          currency,
          unit_amount: amountInMinorUnits,
          product_data: {
            name: `EcoCycle Collection Fee (${reqDoc.requestNumber})`,
            description: `${reqDoc.finalFeeDetails?.totalActualWeightKg ?? reqDoc.actualWeightKg ?? 0} kg collected waste processing & disposal`,
          },
        },
        quantity: 1,
      },
    ],
    metadata: {
      paymentId,
      requestId,
      requestNumber: reqDoc.requestNumber,
      customerId: customerUser.id,
    },
    payment_intent_data: {
      metadata: {
        paymentId,
        requestId,
        requestNumber: reqDoc.requestNumber,
        customerId: customerUser.id,
      },
    },
    success_url: successUrl,
    cancel_url: cancelUrl,
  }).catch((error: unknown) => {
    // Never forward raw upstream errors to the client: Stripe messages can
    // embed credential material. Log redacted, contextual diagnostics
    // server-side and return a safe, actionable error instead.
    const stripeError = error as {
      type?: string;
      code?: string;
      message?: string;
    };
    console.error(
      `[Stripe Checkout] Session creation failed for request ${reqDoc.requestNumber} ` +
        `(type=${stripeError.type ?? 'unknown'}, code=${stripeError.code ?? 'n/a'}): ` +
        `${redactStripeSecrets(stripeError.message ?? String(error))}`
    );
    throw new ApiError(
      502,
      'Unable to start checkout with the payment provider right now. Please try again.'
    );
  });

  console.info(
    `[Stripe Checkout] Created session ${session.id} for request ${reqDoc.requestNumber} ` +
      `(amount=${amountInMinorUnits} ${currency})`
  );

  if (!session.url) {
    throw new ApiError(502, 'Stripe Checkout did not return a redirect URL.');
  }

  const now = new Date();
  const paymentDoc: PaymentDocument = {
    _id: paymentObjectId,
    requestId,
    requestNumber: reqDoc.requestNumber,
    customerId: customerUser.id,
    customer: {
      id: customerUser.id,
      name: customerUser.name,
      email: customerUser.email,
    },
    amount: expectedAmount,
    amountInMinorUnits,
    currency,
    status: 'PENDING',
    paymentMethod: session.payment_method_types?.[0] ?? 'card',
    stripeCheckoutSessionId: session.id,
    verified: false,
    stripeEventIds: [],
    createdAt: now,
    updatedAt: now,
  };

  await paymentsCol.insertOne(paymentDoc);

  await requestsCol.updateOne(
    {
      _id: reqObjId,
      status: 'AWAITING_PAYMENT',
      paymentStatus: { $ne: 'PAID' },
    },
    {
      $set: {
        paymentStatus: 'PENDING',
        updatedAt: now,
      },
    }
  );

  return {
    checkoutUrl: session.url,
    paymentId,
    sessionId: session.id,
    amount: expectedAmount,
    currency,
  };
};

const extractPaymentMethodAndTransaction = async (
  session: Stripe.Checkout.Session
): Promise<{
  paymentIntentId?: string;
  transactionId: string;
  paymentMethod: string;
}> => {
  const paymentIntentId =
    typeof session.payment_intent === 'string'
      ? session.payment_intent
      : session.payment_intent?.id;

  let transactionId = paymentIntentId || session.id;
  let paymentMethod = session.payment_method_types?.[0] ?? 'card';

  if (paymentIntentId) {
    try {
      const pi = await stripe.paymentIntents.retrieve(paymentIntentId, {
        expand: ['latest_charge'],
      });
      const charge =
        pi.latest_charge && typeof pi.latest_charge !== 'string'
          ? pi.latest_charge
          : null;

      if (charge?.id) {
        transactionId = charge.id;
      }

      const cardDetails = charge?.payment_method_details?.card;
      if (cardDetails?.brand && cardDetails?.last4) {
        paymentMethod = `${cardDetails.brand.toUpperCase()} •••• ${cardDetails.last4}`;
      } else if (charge?.payment_method_details?.type) {
        paymentMethod = charge.payment_method_details.type;
      }
    } catch {
      // Safe fallback to session-level identifiers if live PaymentIntent retrieval fails in tests
    }
  }

  return {
    ...(paymentIntentId ? { paymentIntentId } : {}),
    transactionId,
    paymentMethod,
  };
};

const syncPaidRequestRecord = async (
  paidPayment: PaymentDocument & { _id: ObjectId }
): Promise<void> => {
  const requestsCol = getPickupRequestsCollection();
  const reqObjId = new ObjectId(paidPayment.requestId);
  const paidDate = paidPayment.paidAt ?? new Date();
  const paidIso =
    paidDate instanceof Date
      ? paidDate.toISOString()
      : new Date(paidDate).toISOString();
  const txLabel =
    paidPayment.transactionId ||
    paidPayment.stripePaymentIntentId ||
    paidPayment.stripeCheckoutSessionId;

  const timelineEntry: PickupRequestTimelineEntry = {
    action: 'PAID',
    actorId: paidPayment.customerId,
    actorName: paidPayment.customer.name,
    actorRole: 'customer',
    note: `Verified Stripe payment of $${paidPayment.amount.toFixed(2)} ${paidPayment.currency.toUpperCase()} (${txLabel}).`,
    timestamp: paidIso,
  };

  const updatedRequest = await requestsCol.findOneAndUpdate(
    {
      _id: reqObjId,
      paymentStatus: { $ne: 'PAID' },
      status: 'AWAITING_PAYMENT',
    },
    {
      $set: {
        paymentStatus: 'PAID',
        status: 'PAID',
        paidAt: paidIso,
        updatedAt: new Date(),
      },
      $push: {
        timeline: timelineEntry,
      },
    },
    { returnDocument: 'after' }
  );

  const reqDoc = updatedRequest ?? (await requestsCol.findOne({ _id: reqObjId }));
  const paymentIdStr = paidPayment._id.toHexString();
  const formattedAmount = `$${paidPayment.amount.toFixed(2)} ${paidPayment.currency.toUpperCase()}`;

  const notifications: CreateNotificationInput[] = [
    {
      userId: paidPayment.customerId,
      recipientRole: 'customer',
      type: 'PAYMENT_COMPLETED',
      title: 'Payment successful',
      message: `Your payment of ${formattedAmount} for request ${paidPayment.requestNumber} was successful.`,
      relatedRequestId: paidPayment.requestId,
      requestNumber: paidPayment.requestNumber,
      eventKey: `PAYMENT_COMPLETED:${paidPayment.requestId}:${paymentIdStr}`,
    },
  ];

  const assignedOperatorId =
    reqDoc?.operatorId || reqDoc?.assignedOperator?.id;
  if (assignedOperatorId) {
    notifications.push({
      userId: assignedOperatorId,
      recipientRole: 'operator',
      type: 'PAYMENT_COMPLETED',
      title: 'Customer payment completed',
      message: `${paidPayment.customer.name} completed payment of ${formattedAmount} for request ${paidPayment.requestNumber}. You can proceed with recycling.`,
      relatedRequestId: paidPayment.requestId,
      requestNumber: paidPayment.requestNumber,
      eventKey: `PAYMENT_COMPLETED_OPERATOR:${paidPayment.requestId}:${paymentIdStr}:${assignedOperatorId}`,
    });
  }

  try {
    const adminDocs = await getUsersCollection()
      .find({ role: 'admin', banned: { $ne: true } })
      .toArray();

    for (const adminDoc of adminDocs) {
      const adminId =
        typeof adminDoc._id === 'string'
          ? adminDoc._id
          : adminDoc._id.toHexString();

      notifications.push({
        userId: adminId,
        recipientRole: 'admin',
        type: 'PAYMENT_COMPLETED',
        title: 'Payment received',
        message: `Payment of ${formattedAmount} received from ${paidPayment.customer.name} for request ${paidPayment.requestNumber}.`,
        relatedRequestId: paidPayment.requestId,
        requestNumber: paidPayment.requestNumber,
        eventKey: `PAYMENT_COMPLETED_ADMIN:${paidPayment.requestId}:${paymentIdStr}:${adminId}`,
      });
    }
  } catch (error) {
    console.error(
      '[Notifications] Failed to load admins for payment notification:',
      error
    );
  }

  await notifyManySafely(notifications);
};

const processVerifiedSuccessfulSession = async (
  session: Stripe.Checkout.Session,
  eventId: string
): Promise<{ processed: boolean; reason?: string }> => {
  await ensurePaymentIndexes();

  const paymentsCol = getPaymentsCollection();

  const metadataPaymentId = session.metadata?.paymentId;
  const paymentQuery: Filter<PaymentDocument> =
    metadataPaymentId && ObjectId.isValid(metadataPaymentId)
      ? {
          _id: new ObjectId(metadataPaymentId),
          stripeCheckoutSessionId: session.id,
        }
      : { stripeCheckoutSessionId: session.id };

  const payment = await paymentsCol.findOne(paymentQuery);
  if (!payment) {
    throw new ApiError(
      404,
      `No matching local payment attempt found for Stripe session ${session.id}.`
    );
  }

  // Verify metadata ownership & expected amount/currency strictly against DB
  if (
    session.metadata?.requestId &&
    session.metadata.requestId !== payment.requestId
  ) {
    throw new ApiError(400, 'Stripe session metadata requestId mismatch.');
  }

  if (
    session.metadata?.customerId &&
    session.metadata.customerId !== payment.customerId
  ) {
    throw new ApiError(400, 'Stripe session metadata customerId mismatch.');
  }

  if (session.amount_total !== payment.amountInMinorUnits) {
    throw new ApiError(
      400,
      `Stripe amount mismatch: expected ${payment.amountInMinorUnits}, received ${session.amount_total}.`
    );
  }

  const receivedCurrency = (session.currency ?? '').trim().toLowerCase();
  if (receivedCurrency !== payment.currency.toLowerCase()) {
    throw new ApiError(
      400,
      `Stripe currency mismatch: expected ${payment.currency}, received ${receivedCurrency}.`
    );
  }

  if (session.payment_status !== 'paid') {
    return {
      processed: false,
      reason: `Stripe session payment_status is "${session.payment_status}", awaiting settlement.`,
    };
  }

  // Prevent duplicate payment if this request already has a verified PAID record
  const alreadyPaidForRequest = await paymentsCol.findOne({
    requestId: payment.requestId,
    status: 'PAID',
  });

  if (alreadyPaidForRequest) {
    await paymentsCol.updateOne(
      { _id: payment._id },
      {
        ...(alreadyPaidForRequest._id.equals(payment._id)
          ? {}
          : {
              $set: {
                status: 'FAILED',
                failureReason: 'Duplicate session ignored; request already paid.',
                updatedAt: new Date(),
              },
            }),
        $addToSet: { stripeEventIds: eventId },
      }
    );
    await syncPaidRequestRecord(alreadyPaidForRequest);
    return { processed: false, reason: 'Request already paid.' };
  }

  const { paymentIntentId, transactionId, paymentMethod } =
    await extractPaymentMethodAndTransaction(session);

  const now = new Date();
  const nowIso = now.toISOString();

  let updatedPayment: (PaymentDocument & { _id: ObjectId }) | null = null;
  try {
    updatedPayment = await paymentsCol.findOneAndUpdate(
      {
        _id: payment._id,
        status: { $in: ['PENDING', 'FAILED', 'UNPAID'] },
        stripeEventIds: { $ne: eventId },
      },
      {
        $set: {
          status: 'PAID',
          verified: true,
          paymentMethod,
          ...(paymentIntentId ? { stripePaymentIntentId: paymentIntentId } : {}),
          transactionId,
          paidAt: now,
          updatedAt: now,
        },
        $unset: { failureReason: '' },
        $addToSet: { stripeEventIds: eventId },
      },
      { returnDocument: 'after' }
    );
  } catch (error: unknown) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code?: number }).code === 11000
    ) {
      return { processed: false, reason: 'Duplicate payment prevented by index.' };
    }
    throw error;
  }

  if (!updatedPayment) {
    return { processed: false, reason: 'Payment already processed.' };
  }

  await syncPaidRequestRecord(updatedPayment);

  console.info(
    `[Stripe Webhook] Payment ${updatedPayment._id.toHexString()} marked PAID (verified=true) for request ${payment.requestNumber} (${payment.requestId}), session=${session.id}, tx=${transactionId}`
  );

  return { processed: true };
};

const markPaymentAttemptFailed = async (
  session: Stripe.Checkout.Session,
  eventId: string,
  reason: string
): Promise<{ processed: boolean }> => {
  await ensurePaymentIndexes();

  const paymentsCol = getPaymentsCollection();
  const requestsCol = getPickupRequestsCollection();

  const payment = await paymentsCol.findOne({
    stripeCheckoutSessionId: session.id,
  });
  if (!payment) {
    return { processed: false };
  }

  if (payment.status === 'PAID') {
    await paymentsCol.updateOne(
      { _id: payment._id },
      { $addToSet: { stripeEventIds: eventId } }
    );
    return { processed: false };
  }

  const now = new Date();
  await paymentsCol.updateOne(
    {
      _id: payment._id,
      status: { $ne: 'PAID' },
      stripeEventIds: { $ne: eventId },
    },
    {
      $set: {
        status: 'FAILED',
        verified: false,
        failureReason: reason,
        updatedAt: now,
      },
      $addToSet: { stripeEventIds: eventId },
    }
  );

  const otherActiveOrPaid = await paymentsCol.findOne({
    requestId: payment.requestId,
    _id: { $ne: payment._id },
    status: { $in: ['PAID', 'PENDING'] },
  });

  if (!otherActiveOrPaid && ObjectId.isValid(payment.requestId)) {
    await requestsCol.updateOne(
      {
        _id: new ObjectId(payment.requestId),
        status: 'AWAITING_PAYMENT',
        paymentStatus: { $ne: 'PAID' },
      },
      {
        $set: {
          paymentStatus: 'FAILED',
          updatedAt: now,
        },
      }
    );
  }

  return { processed: true };
};

export const handleStripeWebhook = async (
  rawBody: Buffer,
  signature: string | undefined
): Promise<{ received: boolean; duplicate?: boolean; eventType: string }> => {
  if (!signature) {
    console.warn('[Stripe Webhook] Rejected: missing Stripe-Signature header.');
    throw new ApiError(400, 'Missing Stripe-Signature header.');
  }

  if (!Buffer.isBuffer(rawBody)) {
    console.warn('[Stripe Webhook] Rejected: request body is not a raw Buffer.');
    throw new ApiError(400, 'Stripe webhook requires raw request payload.');
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(
      rawBody,
      signature,
      env.STRIPE_WEBHOOK_SECRET
    );
    console.info(
      `[Stripe Webhook] Signature verified for event ${event.id} (${event.type})`
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Invalid Stripe webhook signature.';
    console.warn(
      `[Stripe Webhook] Signature verification failed: ${message}`
    );
    throw new ApiError(400, `Webhook signature verification failed: ${message}`);
  }

  await ensurePaymentIndexes();
  const paymentsCol = getPaymentsCollection();

  const duplicateEvent = await paymentsCol.findOne({
    stripeEventIds: event.id,
  });
  if (duplicateEvent) {
    console.info(
      `[Stripe Webhook] Duplicate event ${event.id} (${event.type}) ignored cleanly.`
    );
    return { received: true, duplicate: true, eventType: event.type };
  }

  if (
    event.type === 'checkout.session.completed' ||
    event.type === 'checkout.session.async_payment_succeeded'
  ) {
    const session = event.data.object as Stripe.Checkout.Session;
    const outcome = await processVerifiedSuccessfulSession(session, event.id);
    if (!outcome.processed) {
      console.info(
        `[Stripe Webhook] Session ${session.id} not updated (${outcome.reason ?? 'no-op'}).`
      );
    }
  } else if (event.type === 'checkout.session.async_payment_failed') {
    const session = event.data.object as Stripe.Checkout.Session;
    await markPaymentAttemptFailed(
      session,
      event.id,
      'Async Stripe payment failed.'
    );
    console.info(
      `[Stripe Webhook] Marked payment attempt FAILED for session ${session.id}.`
    );
  } else if (event.type === 'checkout.session.expired') {
    const session = event.data.object as Stripe.Checkout.Session;
    await markPaymentAttemptFailed(
      session,
      event.id,
      'Stripe Checkout session expired.'
    );
    console.info(
      `[Stripe Webhook] Marked expired payment attempt FAILED for session ${session.id}.`
    );
  } else {
    console.info(
      `[Stripe Webhook] Ignored unhandled event type ${event.type} (${event.id}).`
    );
  }

  return { received: true, eventType: event.type };
};

export const cancelCheckoutSession = async (
  customerId: string,
  sessionId: string
): Promise<{ cancelled: boolean; paymentStatus: PaymentStatus }> => {
  await ensurePaymentIndexes();

  const paymentsCol = getPaymentsCollection();
  const requestsCol = getPickupRequestsCollection();

  const payment = await paymentsCol.findOne({
    stripeCheckoutSessionId: sessionId,
  });
  if (!payment) {
    throw new ApiError(404, 'Checkout payment attempt not found.');
  }

  if (payment.customerId !== customerId) {
    throw new ApiError(
      403,
      'You do not have permission to update this payment attempt.'
    );
  }

  if (payment.status === 'PAID') {
    return { cancelled: false, paymentStatus: 'PAID' };
  }

  // Verify with Stripe that this session was NOT paid before marking failed
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  if (session.payment_status === 'paid') {
    return { cancelled: false, paymentStatus: payment.status };
  }

  const now = new Date();
  await paymentsCol.updateOne(
    { _id: payment._id, status: 'PENDING' },
    {
      $set: {
        status: 'FAILED',
        verified: false,
        failureReason: 'Checkout cancelled by customer.',
        updatedAt: now,
      },
    }
  );

  const otherPendingOrPaid = await paymentsCol.findOne({
    requestId: payment.requestId,
    _id: { $ne: payment._id },
    status: { $in: ['PAID', 'PENDING'] },
  });

  if (!otherPendingOrPaid && ObjectId.isValid(payment.requestId)) {
    await requestsCol.updateOne(
      {
        _id: new ObjectId(payment.requestId),
        status: 'AWAITING_PAYMENT',
        paymentStatus: { $ne: 'PAID' },
      },
      {
        $set: {
          paymentStatus: 'FAILED',
          updatedAt: now,
        },
      }
    );
  }

  return { cancelled: true, paymentStatus: 'FAILED' };
};

export const listCustomerPayments = async (
  customerId: string,
  filters: ListPaymentsQueryInput
): Promise<PaymentDTO[]> => {
  const paymentsCol = getPaymentsCollection();
  const query: Filter<PaymentDocument> = { customerId };

  if (filters.status) {
    query.status = filters.status;
  }

  const docs = await paymentsCol
    .find(query)
    .sort({ createdAt: -1 })
    .toArray();

  return docs.map((doc) => toPaymentDTO(doc));
};

/**
 * Admin: list every payment attempt across all customers with status,
 * search, sort and pagination filters (mirrors the admin pickup request list).
 */
export const listAdminPayments = async (
  filters: AdminPaymentsQueryInput
): Promise<{ payments: PaymentDTO[]; pagination: PaginationMeta }> => {
  await ensurePaymentIndexes();

  const paymentsCol = getPaymentsCollection();
  const andConditions: Filter<PaymentDocument>[] = [];

  if (filters.status) {
    andConditions.push({ status: filters.status });
  }

  if (filters.search) {
    const pattern = escapeRegex(filters.search);
    andConditions.push({
      $or: [
        { requestNumber: { $regex: pattern, $options: 'i' } },
        { 'customer.name': { $regex: pattern, $options: 'i' } },
        { 'customer.email': { $regex: pattern, $options: 'i' } },
        { transactionId: { $regex: pattern, $options: 'i' } },
        { stripeCheckoutSessionId: { $regex: pattern, $options: 'i' } },
        { requestId: { $regex: pattern, $options: 'i' } },
      ],
    });
  }

  const query: Filter<PaymentDocument> =
    andConditions.length > 0 ? { $and: andConditions } : {};

  const total = await paymentsCol.countDocuments(query);
  const { pagination, skip, limit } = buildPaginationMeta(
    total,
    filters.page,
    filters.limit
  );

  const sortDirection = filters.sortOrder === 'asc' ? 1 : -1;
  const docs = await paymentsCol
    .find(query)
    .sort({ [filters.sortBy]: sortDirection, _id: -1 })
    .skip(skip)
    .limit(limit)
    .toArray();

  return {
    payments: docs.map((doc) => toPaymentDTO(doc)),
    pagination,
  };
};

export const getCustomerPaymentById = async (
  customerId: string,
  paymentId: string
): Promise<PaymentDTO> => {
  const objectId = parseObjectId(paymentId, 'payment ID');
  const paymentsCol = getPaymentsCollection();

  const doc = await paymentsCol.findOne({ _id: objectId });
  if (!doc) {
    throw new ApiError(404, 'Payment record not found.');
  }

  if (doc.customerId !== customerId) {
    throw new ApiError(
      403,
      'You do not have permission to view this payment record.'
    );
  }

  return toPaymentDTO(doc);
};

export interface RequestPaymentStatusResult {
  requestId: string;
  requestNumber: string;
  requestStatus: string;
  paymentStatus: PaymentStatus;
  finalFee: number;
  currency: string;
  latestPayment: PaymentDTO | null;
}

const reconcileRequestPaymentsWithStripe = async (
  customerId: string,
  requestId: string,
  requestedSessionId?: string
): Promise<void> => {
  const paymentsCol = getPaymentsCollection();

  const existingPaidPayment = await paymentsCol.findOne({
    requestId,
    customerId,
    status: 'PAID',
  });
  if (existingPaidPayment) {
    await syncPaidRequestRecord(existingPaidPayment);
    return;
  }

  const candidateDocs: Array<PaymentDocument & { _id: ObjectId }> = [];
  if (requestedSessionId) {
    const matchedDoc = await paymentsCol.findOne({
      requestId,
      customerId,
      stripeCheckoutSessionId: requestedSessionId,
    });
    if (matchedDoc) {
      candidateDocs.push(matchedDoc);
    }
  }

  const recentAttemptDocs = await paymentsCol
    .find({ requestId, customerId })
    .sort({ createdAt: -1 })
    .limit(3)
    .toArray();

  const seenSessionIds = new Set<string>();
  const orderedCandidates = [...candidateDocs, ...recentAttemptDocs].filter(
    (doc) => {
      if (
        !doc.stripeCheckoutSessionId ||
        seenSessionIds.has(doc.stripeCheckoutSessionId)
      ) {
        return false;
      }
      seenSessionIds.add(doc.stripeCheckoutSessionId);
      return true;
    }
  );

  for (const candidate of orderedCandidates) {
    try {
      const session = await stripe.checkout.sessions.retrieve(
        candidate.stripeCheckoutSessionId
      );

      if (session.payment_status === 'paid' && session.status === 'complete') {
        const outcome = await processVerifiedSuccessfulSession(
          session,
          `session_retrieve:${session.id}`
        );
        if (outcome.processed) {
          console.info(
            `[Stripe Reconcile] Verified paid Checkout session ${session.id} directly with Stripe for request ${requestId}.`
          );
        }
        return;
      }

      if (session.status === 'expired' && candidate.status === 'PENDING') {
        await markPaymentAttemptFailed(
          session,
          `session_expired:${session.id}`,
          'Stripe Checkout session expired.'
        );
      }
    } catch (error: unknown) {
      const message =
        error instanceof Error
          ? error.message
          : 'Unable to retrieve Stripe session.';
      console.warn(
        `[Stripe Reconcile] Failed checking session ${candidate.stripeCheckoutSessionId}: ${message}`
      );
    }
  }
};

export const getCustomerRequestPaymentStatus = async (
  customerId: string,
  requestId: string,
  sessionId?: string
): Promise<RequestPaymentStatusResult> => {
  const reqObjId = parseObjectId(requestId, 'pickup request ID');
  const requestsCol = getPickupRequestsCollection();
  const paymentsCol = getPaymentsCollection();

  let reqDoc = await requestsCol.findOne({ _id: reqObjId });
  if (!reqDoc) {
    throw new ApiError(404, 'Pickup request not found.');
  }

  if (reqDoc.customerId !== customerId) {
    throw new ApiError(
      403,
      'You do not have permission to view payment status for this request.'
    );
  }

  // Fallback reconciliation: if webhook hasn't arrived yet (or failed delivery),
  // directly verify the Checkout Session with Stripe's API before returning PENDING.
  if (reqDoc.paymentStatus !== 'PAID' || reqDoc.status === 'AWAITING_PAYMENT') {
    await reconcileRequestPaymentsWithStripe(customerId, requestId, sessionId);
    const refreshedReqDoc = await requestsCol.findOne({ _id: reqObjId });
    if (refreshedReqDoc) {
      reqDoc = refreshedReqDoc;
    }
  }

  let paymentDoc = sessionId
    ? await paymentsCol.findOne({
        requestId,
        customerId,
        stripeCheckoutSessionId: sessionId,
      })
    : null;

  if (!paymentDoc) {
    paymentDoc = await paymentsCol.findOne(
      { requestId, customerId },
      { sort: { createdAt: -1 } }
    );
  }

  return {
    requestId,
    requestNumber: reqDoc.requestNumber,
    requestStatus: reqDoc.status,
    paymentStatus: reqDoc.paymentStatus,
    finalFee: Number(reqDoc.finalFee ?? 0),
    currency: String(reqDoc.feeCurrency ?? env.STRIPE_CURRENCY ?? 'usd').toLowerCase(),
    latestPayment: paymentDoc ? toPaymentDTO(paymentDoc) : null,
  };
};
