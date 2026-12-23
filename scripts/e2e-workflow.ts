// /**
//  * End-to-end workflow test for the EcoCycle payment + pickup status flow.
//  *
//  * Boots the real Express app in-process against an ISOLATED MongoDB test
//  * database (dropped when the run finishes) on port 5099, then drives the
//  * full customer / operator / admin journeys over HTTP:
//  *
//  *   1.  Auth: one-time admin setup, operator accounts, customer sign-up
//  *   2.  Customer creates a pickup request (UNPAID)
//  *   3.  Admin approves + assigns an operator (RBAC negatives included)
//  *   4.  Operator schedules, records collection, confirms the final fee
//  *   5.  "Mark as Completed" refused before verified payment (400) and by
//  *       non-assigned operators / wrong roles (403)
//  *   6.  Customer opens a Stripe Checkout session (test mode)
//  *   7.  The hosted Checkout settles (payment_status: "paid") and Stripe
//  *       delivers a signed checkout.session.completed event to the endpoint:
//  *       bad/missing signature attempts are rejected with 400 and never
//  *       mark the payment paid; the valid signed event marks it PAID.
//  *       (The hosted page itself needs a browser, so the settled session
//  *       payload is synthesized here and signed with the real webhook
//  *       secret — signature verification and all handler logic are genuine.)
//  *   8.  Payment status PAID + paidAt; pickup request stays separate but
//  *       mirrors PAID + paidAt after webhook verification
//  *   9.  Operator sees paid requests (incl. new paymentStatus filter) and
//  *       request details; completion before recycling processing refused (400)
//  *   10. Operator processes recycling, then Mark as Completed succeeds:
//  *       status COMPLETED + completedAt + completedBy (operator ID)
//  *   11. Duplicate completion refused (400)
//  *   12. Customer sees Paid and Completed as separate statuses
//  *   13. Admin views all payment + pickup statuses; RBAC negatives on the
//  *       new /admin/payments endpoint; invalid filters rejected (400)
//  *
//  * Run: npm run test:e2e
//  */
// import crypto from 'node:crypto';

// const TEST_DB = 'ecocycle_e2e_test';
// const TEST_PORT = 5099;
// const BASE_URL = `http://localhost:${TEST_PORT}`;
// /** Trusted origin from .env (BETTER_AUTH_URL) — required by Better Auth. */
// const AUTH_ORIGIN = 'http://localhost:5000';
// const PASSWORD = 'E2eTest!2026';

// // Env must be set BEFORE any ../src module loads (env.ts reads at import).
// process.env.DB_NAME = TEST_DB;
// process.env.PORT = String(TEST_PORT);
// process.env.VERCEL = '1'; // stop server.ts from auto-listening on PORT

// // ---------------------------------------------------------------------------
// // Tiny test harness
// // ---------------------------------------------------------------------------
// let passed = 0;
// const failures: string[] = [];

// const check = (condition: boolean, label: string, detail?: unknown): boolean => {
//   if (condition) {
//     passed += 1;
//     console.log(`  ok   ${label}`);
//   } else {
//     const suffix = detail !== undefined ? ` :: ${JSON.stringify(detail)}` : '';
//     failures.push(`${label}${suffix}`);
//     console.log(`  FAIL ${label}${suffix}`);
//   }
//   return condition;
// };

// class AbortTestError extends Error {}

// /** Structural assertion: records the result and aborts the run on failure. */
// const must = (condition: boolean, label: string, detail?: unknown): boolean => {
//   const ok = check(condition, label, detail);
//   if (!ok) throw new AbortTestError(label);
//   return ok;
// };

// interface HttpResult {
//   status: number;
//   body: Record<string, unknown>;
// }

// class ApiClient {
//   private readonly cookies = new Map<string, string>();

//   async request(
//     method: string,
//     path: string,
//     options: { body?: unknown; headers?: Record<string, string> } = {}
//   ): Promise<HttpResult> {
//     const cookieHeader = Array.from(this.cookies.entries())
//       .map(([k, v]) => `${k}=${v}`)
//       .join('; ');

//     const res = await fetch(`${BASE_URL}${path}`, {
//       method,
//       headers: {
//         'content-type': 'application/json',
//         origin: AUTH_ORIGIN,
//         ...(cookieHeader ? { cookie: cookieHeader } : {}),
//         ...(options.headers ?? {}),
//       },
//       ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
//     });

//     for (const setCookie of res.headers.getSetCookie()) {
//       const [pair] = setCookie.split(';');
//       const eq = pair.indexOf('=');
//       if (eq > 0) this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
//     }

//     const text = await res.text();
//     let body: Record<string, unknown> = {};
//     try {
//       body = JSON.parse(text) as Record<string, unknown>;
//     } catch {
//       body = { raw: text };
//     }
//     return { status: res.status, body };
//   }
// }

// const tomorrow = (): string =>
//   new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

// const today = (): string => new Date().toISOString().slice(0, 10);

// // ---------------------------------------------------------------------------
// // Main
// // ---------------------------------------------------------------------------
// const main = async (): Promise<void> => {
//   console.log(`\n=== EcoCycle E2E workflow test (db=${TEST_DB}, port=${TEST_PORT}) ===\n`);

//   // Load env (dotenv) + connect to the isolated DB + init Better Auth.
//   const { env } = await import('../src/config/env.js');
//   const { connectDB, closeDB, getDB } = await import('../src/config/db.js');
//   const { getAuth, initAuth } = await import('../src/config/auth.js');
//   const { ObjectId } = await import('mongodb');
//   const { stripe } = await import('../src/config/stripe.js');

//   const db = await connectDB();
//   await db.dropDatabase(); // clean slate (also clears leftovers from a failed run)
//   initAuth();

//   const { default: app } = await import('../src/server.js');
//   const server = await new Promise<import('node:http').Server>((resolve) => {
//     const s = app.listen(TEST_PORT, () => resolve(s));
//   });

//   try {
//     // -- Step 1: auth -------------------------------------------------------
//     console.log('\n[1] Authentication');
//     const anon = new ApiClient();

//     const health = await anon.request('GET', '/api/v1/health');
//     must(health.status === 200, 'health check responds', health);

//     const admin = new ApiClient();
//     const setup = await admin.request('POST', '/api/v1/auth/setup-admin', {
//       headers: { 'x-admin-setup-token': env.ADMIN_SETUP_TOKEN },
//       body: {
//         name: 'E2E Admin',
//         email: `e2e.admin.${Date.now()}@ecocycle.test`,
//         password: PASSWORD,
//         phone: '+15550001000',
//       },
//     });
//     must(setup.status === 201, 'initial admin created via setup-admin', setup);
//     const adminEmail = ((setup.body as { data?: { user?: { email?: string } } }).data?.user?.email) ?? '';

//     const adminLogin = await admin.request('POST', '/api/auth/sign-in/email', {
//       body: { email: adminEmail, password: PASSWORD },
//     });
//     must(adminLogin.status === 200, 'admin signs in', adminLogin);

//     // Operators are created server-side (Better Auth admin plugin owns roles).
//     const auth = getAuth();
//     const operatorEmail1 = `e2e.op1.${Date.now()}@ecocycle.test`;
//     const operatorEmail2 = `e2e.op2.${Date.now()}@ecocycle.test`;
//     const op1Created = await auth.api.createUser({
//       body: {
//         name: 'E2E Operator One',
//         email: operatorEmail1,
//         password: PASSWORD,
//         data: { phone: '+15550002001' },
//       },
//     });
//     const op2Created = await auth.api.createUser({
//       body: {
//         name: 'E2E Operator Two',
//         email: operatorEmail2,
//         password: PASSWORD,
//         data: { phone: '+15550002002' },
//       },
//     });
//     // Ensure the operator role regardless of plugin input handling.
//     await db
//       .collection('user')
//       .updateMany(
//         { email: { $in: [operatorEmail1, operatorEmail2] } },
//         { $set: { role: 'operator' } }
//       );
//     const op1Id = op1Created.user.id;
//     const op2Id = op2Created.user.id;
//     const op1Doc = await db.collection('user').findOne({ email: operatorEmail1 });
//     must(op1Doc?.role === 'operator', 'operator role persisted', op1Doc?.role);

//     const operator1 = new ApiClient();
//     const op1Login = await operator1.request('POST', '/api/auth/sign-in/email', {
//       body: { email: operatorEmail1, password: PASSWORD },
//     });
//     must(op1Login.status === 200, 'operator one signs in', op1Login);

//     const operator2 = new ApiClient();
//     const op2Login = await operator2.request('POST', '/api/auth/sign-in/email', {
//       body: { email: operatorEmail2, password: PASSWORD },
//     });
//     must(op2Login.status === 200, 'operator two signs in', op2Login);

//     const customer = new ApiClient();
//     const customerEmail = `e2e.customer.${Date.now()}@ecocycle.test`;
//     const signup = await customer.request('POST', '/api/auth/sign-up/email', {
//       body: {
//         name: 'E2E Customer',
//         email: customerEmail,
//         password: PASSWORD,
//         phone: '+15550003000',
//       },
//     });
//     must(signup.status === 200, 'customer signs up', signup);
//     const customerId = (
//       signup.body as { user?: { id?: string } }
//     ).user?.id;
//     must(typeof customerId === 'string' && customerId.length > 0, 'customer id captured');

//     // -- Seed area + category (direct inserts; not the focus of this test) --
//     const now = new Date();
//     const areaRes = await db.collection('areas').insertOne({
//       name: `E2E Area ${Date.now()}`,
//       city: 'E2E City',
//       description: 'Area created by the E2E workflow test.',
//       status: 'active',
//       createdAt: now,
//       updatedAt: now,
//     });
//     const areaId = areaRes.insertedId.toHexString();
//     const categoryRes = await db.collection('categories').insertOne({
//       name: `E2E Plastic ${Date.now()}`,
//       description: 'Category created by the E2E workflow test.',
//       imageUrl: 'https://example.com/e2e-category.png',
//       pricePerKg: 1.5,
//       status: 'active',
//       createdAt: now,
//       updatedAt: now,
//     });
//     const categoryId = categoryRes.insertedId.toHexString();

//     // -- Step 2: customer creates a pickup request -------------------------
//     console.log('\n[2] Customer creates pickup request');
//     const created = await customer.request('POST', '/api/v1/pickup-requests', {
//       body: {
//         items: [{ categoryId, estimatedWeightKg: 4, description: 'E2E plastics' }],
//         areaId,
//         pickupAddress: '123 E2E Test Street',
//         preferredDate: tomorrow(),
//         timeSlot: '08:00 AM - 11:00 AM',
//         instructions: 'Leave at the door.',
//       },
//     });
//     must(created.status === 201, 'pickup request created (201)', created);
//     const request = (created.body as { data?: { request?: Record<string, unknown> } })
//       .data?.request;
//     must(!!request, 'request payload returned');
//     const requestId = request?.id as string;
//     must(typeof requestId === 'string' && requestId.length > 0, 'request id captured');
//     check(request?.status === 'REQUESTED', 'initial status REQUESTED', request?.status);
//     check(request?.paymentStatus === 'UNPAID', 'initial paymentStatus UNPAID', request?.paymentStatus);

//     // -- Step 3: admin approves + assigns operator -------------------------
//     console.log('\n[3] Admin approves and assigns operator (with RBAC checks)');
//     const customerTriesApprove = await customer.request(
//       'PATCH',
//       `/api/v1/admin/requests/${requestId}/approve`,
//       { body: { operatorId: op1Id } }
//     );
//     check(customerTriesApprove.status === 403, 'customer cannot approve (403)', customerTriesApprove.status);

//     const operatorTriesApprove = await operator1.request(
//       'PATCH',
//       `/api/v1/admin/requests/${requestId}/approve`,
//       { body: { operatorId: op1Id } }
//     );
//     check(operatorTriesApprove.status === 403, 'operator cannot approve (403)', operatorTriesApprove.status);

//     const approve = await admin.request(
//       'PATCH',
//       `/api/v1/admin/requests/${requestId}/approve`,
//       { body: { operatorId: op1Id } }
//     );
//     must(approve.status === 200, 'admin approves request (200)', approve);
//     const approvedReq = (approve.body as { data?: { request?: Record<string, unknown> } })
//       .data?.request;
//     check(approvedReq?.status === 'APPROVED', 'status APPROVED', approvedReq?.status);
//     check(
//       (approvedReq?.assignedOperator as { id?: string } | undefined)?.id === op1Id,
//       'assigned operator is operator one'
//     );

//     // -- Step 4: operator schedules, collects, confirms final fee ----------
//     console.log('\n[4] Operator schedules, collects and confirms final fee');
//     const schedule = await operator1.request(
//       'PATCH',
//       `/api/v1/operator/requests/${requestId}/schedule`,
//       { body: { confirmedDate: tomorrow(), confirmedTimeSlot: '11:00 AM - 02:00 PM' } }
//     );
//     must(schedule.status === 200, 'pickup scheduled (200)', schedule);
//     check(
//       (schedule.body as { data?: { request?: { status?: string } } }).data?.request?.status ===
//         'SCHEDULED',
//       'status SCHEDULED'
//     );

//     const wrongOpSchedule = await operator2.request(
//       'PATCH',
//       `/api/v1/operator/requests/${requestId}/schedule`,
//       { body: { confirmedDate: tomorrow(), confirmedTimeSlot: '11:00 AM - 02:00 PM' } }
//     );
//     check(wrongOpSchedule.status === 403, 'non-assigned operator cannot schedule (403)', wrongOpSchedule.status);

//     const collect = await operator1.request(
//       'POST',
//       `/api/v1/operator/requests/${requestId}/collect`,
//       { body: { items: [{ categoryId, actualWeightKg: 4 }], collectionDate: today() } }
//     );
//     must(collect.status === 200, 'waste collection recorded (200)', collect);
//     check(
//       (collect.body as { data?: { request?: { status?: string } } }).data?.request?.status ===
//         'COLLECTED',
//       'status COLLECTED'
//     );

//     const finalFee = await operator1.request(
//       'GET',
//       `/api/v1/operator/requests/${requestId}/final-fee`
//     );
//     must(finalFee.status === 200, 'final fee breakdown available (200)', finalFee);
//     const finalFeeValue = (
//       finalFee.body as { data?: { finalFeeSummary?: { finalFee?: number } } }
//     ).data?.finalFeeSummary?.finalFee;
//     check(finalFeeValue === 6, 'final fee is $6.00 (4kg x $1.50)', finalFeeValue);

//     const confirmFee = await operator1.request(
//       'POST',
//       `/api/v1/operator/requests/${requestId}/confirm-final-fee`
//     );
//     must(confirmFee.status === 200, 'final fee confirmed (200)', confirmFee);
//     check(
//       (confirmFee.body as { data?: { request?: { status?: string } } }).data?.request?.status ===
//         'AWAITING_PAYMENT',
//       'status AWAITING_PAYMENT'
//     );

//     // -- Step 5: completion blocked before payment / by wrong operator ------
//     console.log('\n[5] Completion guards before payment');
//     const completeBeforePayByOp2 = await operator2.request(
//       'PATCH',
//       `/api/v1/operator/requests/${requestId}/complete`
//     );
//     check(
//       completeBeforePayByOp2.status === 403,
//       'non-assigned operator cannot mark completed (403)',
//       completeBeforePayByOp2.status
//     );

//     const completeBeforePay = await operator1.request(
//       'PATCH',
//       `/api/v1/operator/requests/${requestId}/complete`
//     );
//     check(
//       completeBeforePay.status === 400,
//       'completion refused before verified payment (400)',
//       completeBeforePay.status
//     );

//     const customerComplete = await customer.request(
//       'PATCH',
//       `/api/v1/operator/requests/${requestId}/complete`
//     );
//     check(customerComplete.status === 403, 'customer cannot mark completed (403)', customerComplete.status);

//     // -- Step 6: Stripe checkout -------------------------------------------
//     console.log('\n[6] Customer opens Stripe Checkout session');
//     const checkout = await customer.request('POST', '/api/v1/payments/create-checkout-session', {
//       body: { requestId },
//     });
//     must(checkout.status === 201, 'checkout session created (201)', checkout);
//     const checkoutData = (checkout.body as {
//       data?: { sessionId?: string; checkoutUrl?: string; amount?: number };
//     }).data;
//     must(!!checkoutData?.sessionId, 'session id returned');
//     const sessionId = checkoutData.sessionId as string;
//     check(
//       typeof checkoutData.checkoutUrl === 'string' && checkoutData.checkoutUrl.includes('checkout.stripe.com'),
//       'checkout URL points at Stripe'
//     );
//     check(checkoutData.amount === 6, 'checkout amount matches final fee', checkoutData.amount);

//     const pendingPayment = await db
//       .collection('payments')
//       .findOne({ stripeCheckoutSessionId: sessionId });
//     must(!!pendingPayment, 'payment record exists (PENDING)');
//     check(pendingPayment?.status === 'PENDING', 'payment status PENDING before webhook', pendingPayment?.status);
//     check(pendingPayment?.verified === false, 'payment not verified before webhook');

//     // -- Step 7: signed webhook verifies the settled payment ---------------
//     console.log('\n[7] Settled payment verified through signed webhook');

//     // The session is real (created above); mark it settled exactly the way
//     // Stripe does once the hosted Checkout page completes. The handler
//     // validates signature, metadata ownership, amount and currency against
//     // the local payment record, so every guard still runs for real.
//     const liveSession = await stripe.checkout.sessions.retrieve(sessionId);
//     const settledSession = {
//       id: liveSession.id,
//       object: 'checkout.session' as const,
//       api_version: '2024-06-20',
//       created: liveSession.created,
//       livemode: false,
//       status: 'complete' as const,
//       payment_status: 'paid' as const,
//       payment_intent: `pi_e2e_${crypto.randomBytes(8).toString('hex')}`,
//       payment_method_types: liveSession.payment_method_types ?? ['card'],
//       metadata: liveSession.metadata ?? {},
//       amount_total: liveSession.amount_total,
//       currency: liveSession.currency,
//       customer_details: liveSession.customer_details ?? null,
//       customer_email: liveSession.customer_email ?? null,
//       client_reference_id: liveSession.client_reference_id ?? null,
//     };

//     // 7a. Missing signature -> 400, payment untouched.
//     const noSig = await fetch(`${BASE_URL}/api/v1/payments/webhook`, {
//       method: 'POST',
//       headers: { 'content-type': 'application/json' },
//       body: JSON.stringify({ id: 'evt_no_sig', type: 'checkout.session.completed' }),
//     });
//     check(noSig.status === 400, 'webhook without signature rejected (400)', noSig.status);

//     // 7b. Bad signature -> 400, payment untouched.
//     const badSigRes = await fetch(`${BASE_URL}/api/v1/payments/webhook`, {
//       method: 'POST',
//       headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=deadbeef' },
//       body: JSON.stringify({ id: 'evt_bad_sig', type: 'checkout.session.completed' }),
//     });
//     check(badSigRes.status === 400, 'webhook with bad signature rejected (400)', badSigRes.status);

//     const stillPending = await db.collection('payments').findOne({ stripeCheckoutSessionId: sessionId });
//     check(
//       stillPending?.status === 'PENDING',
//       'payment still PENDING after rejected webhook attempts',
//       stillPending?.status
//     );

//     // 7c. Valid signed checkout.session.completed -> payment becomes PAID.
//     const eventId = `evt_e2e_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
//     const webhookEvent = {
//       id: eventId,
//       object: 'event',
//       api_version: '2024-06-20',
//       created: Math.floor(Date.now() / 1000),
//       type: 'checkout.session.completed',
//       data: { object: JSON.parse(JSON.stringify(settledSession)) },
//       livemode: false,
//       pending_webhooks: 0,
//       request: { id: null, idempotency_key: null },
//     };
//     const webhookPayload = JSON.stringify(webhookEvent);
//     const signature = stripe.webhooks.generateTestHeaderString({
//       payload: webhookPayload,
//       secret: env.STRIPE_WEBHOOK_SECRET,
//     });
//     const webhookRes = await fetch(`${BASE_URL}/api/v1/payments/webhook`, {
//       method: 'POST',
//       headers: { 'content-type': 'application/json', 'stripe-signature': signature },
//       body: webhookPayload,
//     });
//     const webhookBody = (await webhookRes.json()) as {
//       received?: boolean;
//       eventType?: string;
//       duplicate?: boolean;
//     };
//     must(
//       webhookRes.status === 200 && webhookBody.received === true,
//       'signed webhook accepted (200)',
//       { status: webhookRes.status, body: webhookBody }
//     );
//     check(webhookBody.eventType === 'checkout.session.completed', 'webhook event type processed', webhookBody.eventType);

//     // Duplicate delivery of the same event is ignored cleanly.
//     const dupRes = await fetch(`${BASE_URL}/api/v1/payments/webhook`, {
//       method: 'POST',
//       headers: { 'content-type': 'application/json', 'stripe-signature': signature },
//       body: webhookPayload,
//     });
//     const dupBody = (await dupRes.json()) as { duplicate?: boolean };
//     check(dupRes.status === 200 && dupBody.duplicate === true, 'duplicate webhook ignored cleanly', dupBody);

//     // -- Step 8: persisted payment state -----------------------------------
//     console.log('\n[8] Payment persisted as PAID with paidAt');
//     const paidPayment = await db.collection('payments').findOne({ stripeCheckoutSessionId: sessionId });
//     check(paidPayment?.status === 'PAID', 'payment status PAID in MongoDB', paidPayment?.status);
//     check(paidPayment?.verified === true, 'payment verified=true (Stripe verified)');
//     check(paidPayment?.paidAt instanceof Date, 'payment paidAt timestamp saved');
//     check(
//       typeof paidPayment?.transactionId === 'string' && paidPayment.transactionId.length > 0,
//       'transaction id recorded'
//     );

//     const paidRequest = await db
//       .collection('pickup_requests')
//       .findOne({ _id: new ObjectId(requestId) });
//     check(paidRequest?.paymentStatus === 'PAID', 'request paymentStatus PAID', paidRequest?.paymentStatus);
//     check(paidRequest?.status === 'PAID', 'request status PAID after webhook', paidRequest?.status);
//     check(typeof paidRequest?.paidAt === 'string', 'request paidAt saved');
//     check(
//       Array.isArray(paidRequest?.timeline) &&
//         paidRequest.timeline.some((t: { action?: string }) => t.action === 'PAID'),
//       'timeline contains PAID entry'
//     );

//     // -- Step 9: customer sees Paid ----------------------------------------
//     console.log('\n[9] Customer dashboard shows Paid');
//     const payStatus = await customer.request('GET', `/api/v1/payments/request/${requestId}/status`);
//     must(payStatus.status === 200, 'customer payment status endpoint (200)', payStatus);
//     const payStatusData = payStatus.body as {
//       data?: {
//         paymentStatus?: string;
//         requestStatus?: string;
//         latestPayment?: { status?: string; verified?: boolean; paidAt?: string };
//       };
//     };
//     check(payStatusData.data?.paymentStatus === 'PAID', 'paymentStatus PAID for customer', payStatusData.data?.paymentStatus);
//     check(payStatusData.data?.requestStatus === 'PAID', 'requestStatus PAID for customer', payStatusData.data?.requestStatus);
//     check(payStatusData.data?.latestPayment?.status === 'PAID', 'latest payment PAID');
//     check(payStatusData.data?.latestPayment?.verified === true, 'latest payment verified');
//     check(!!payStatusData.data?.latestPayment?.paidAt, 'latest payment paidAt exposed');

//     const customerRequests = await customer.request('GET', '/api/v1/pickup-requests/my');
//     const myRequest = (
//       customerRequests.body as { data?: { requests?: Array<Record<string, unknown>> } }
//     ).data?.requests?.find((r) => r.id === requestId);
//     check(myRequest?.paymentStatus === 'PAID', 'customer list shows paymentStatus PAID');
//     check(myRequest?.status === 'PAID', 'customer list shows pickup status PAID (separate fields)');
//     check(typeof myRequest?.paidAt === 'string', 'customer list shows paidAt');

//     const customerPayments = await customer.request('GET', '/api/v1/payments');
//     const myPayment = (
//       customerPayments.body as { data?: { payments?: Array<Record<string, unknown>> } }
//     ).data?.payments?.find((p) => p.requestId === requestId);
//     check(myPayment?.status === 'PAID', 'customer payment history shows PAID');
//     check(!!myPayment?.paidAt, 'customer payment history shows paidAt');

//     // -- Step 10: operator sees paid requests ------------------------------
//     console.log('\n[10] Operator dashboard shows paid pickup requests');
//     const opPaidList = await operator1.request(
//       'GET',
//       '/api/v1/operator/requests?paymentStatus=PAID'
//     );
//     must(opPaidList.status === 200, 'operator list with paymentStatus=PAID (200)', opPaidList);
//     const paidListRequests = (
//       opPaidList.body as { data?: { requests?: Array<Record<string, unknown>> } }
//     ).data?.requests ?? [];
//     check(
//       paidListRequests.some((r) => r.id === requestId),
//       'paid pickup request appears for assigned operator'
//     );
//     check(
//       paidListRequests.every((r) => r.paymentStatus === 'PAID'),
//       'every listed request is PAID'
//     );

//     const opUnpaidList = await operator1.request(
//       'GET',
//       '/api/v1/operator/requests?paymentStatus=UNPAID'
//     );
//     const unpaidListRequests = (
//       opUnpaidList.body as { data?: { requests?: Array<Record<string, unknown>> } }
//     ).data?.requests ?? [];
//     check(
//       !unpaidListRequests.some((r) => r.id === requestId),
//       'paid request excluded from UNPAID filter'
//     );

//     const badFilter = await operator1.request(
//       'GET',
//       '/api/v1/operator/requests?paymentStatus=NOT_A_STATUS'
//     );
//     check(badFilter.status === 400, 'invalid paymentStatus filter rejected (400)', badFilter.status);

//     const opDetail = await operator1.request('GET', `/api/v1/operator/requests/${requestId}`);
//     must(opDetail.status === 200, 'assigned operator views request details (200)', opDetail);
//     const op2Detail = await operator2.request('GET', `/api/v1/operator/requests/${requestId}`);
//     check(op2Detail.status === 403, 'non-assigned operator denied details (403)', op2Detail.status);

//     const opRecyclingList = await operator1.request('GET', '/api/v1/operator/recycling?status=PAID');
//     check(opRecyclingList.status === 200, 'operator recycling list shows paid requests (200)', opRecyclingList.status);

//     // Completion before recycling processing is refused with a clear message.
//     const completeBeforeRecycling = await operator1.request(
//       'PATCH',
//       `/api/v1/operator/requests/${requestId}/complete`
//     );
//     check(
//       completeBeforeRecycling.status === 400,
//       'completion refused while recycling pending (400)',
//       completeBeforeRecycling.status
//     );
//     check(
//       String((completeBeforeRecycling.body as { message?: string }).message ?? '').includes('recycling'),
//       'pending-recycling message explains the guard',
//       (completeBeforeRecycling.body as { message?: string }).message
//     );

//     // -- Step 11: process recycling, then Mark as Completed ----------------
//     console.log('\n[11] Operator processes recycling and marks completed');
//     const processCategory = await operator1.request(
//       'POST',
//       `/api/v1/operator/recycling/${requestId}/categories/${categoryId}`,
//       { body: { recycledWeightKg: 3, nonRecycledWeightKg: 1, notes: 'E2E processing' } }
//     );
//     must(processCategory.status === 200, 'recycling category processed (200)', processCategory);

//     const complete = await operator1.request(
//       'PATCH',
//       `/api/v1/operator/requests/${requestId}/complete`
//     );
//     must(complete.status === 200, 'Mark as Completed succeeds (200)', complete);
//     const completedReq = (complete.body as { data?: { request?: Record<string, unknown> } })
//       .data?.request;
//     check(completedReq?.status === 'COMPLETED', 'status COMPLETED', completedReq?.status);
//     check(typeof completedReq?.completedAt === 'string', 'completedAt returned');
//     check(
//       (completedReq?.completedBy as { id?: string } | undefined)?.id === op1Id,
//       'completedBy contains operator ID'
//     );
//     check(completedReq?.paymentStatus === 'PAID', 'paymentStatus still PAID (separate from pickup status)');

//     const completedDoc = await db
//       .collection('pickup_requests')
//       .findOne({ _id: new ObjectId(requestId) });
//     check(completedDoc?.status === 'COMPLETED', 'MongoDB status COMPLETED');
//     check(typeof completedDoc?.completedAt === 'string', 'MongoDB completedAt saved');
//     check(
//       (completedDoc?.completedBy as { id?: string } | undefined)?.id === op1Id,
//       'MongoDB completedBy.operator ID saved'
//     );
//     check(completedDoc?.paymentStatus === 'PAID', 'MongoDB paymentStatus remains PAID');

//     // Duplicate completion is prevented.
//     const duplicateComplete = await operator1.request(
//       'PATCH',
//       `/api/v1/operator/requests/${requestId}/complete`
//     );
//     check(
//       duplicateComplete.status === 400 || duplicateComplete.status === 409,
//       'duplicate completion refused (400/409)',
//       duplicateComplete.status
//     );

//     // -- Step 12: customer sees Completed ----------------------------------
//     console.log('\n[12] Customer dashboard shows Completed');
//     const customerDetail = await customer.request('GET', `/api/v1/pickup-requests/${requestId}`);
//     must(customerDetail.status === 200, 'customer views request details (200)', customerDetail);
//     const customerReq = (customerDetail.body as { data?: { request?: Record<string, unknown> } })
//       .data?.request;
//     check(customerReq?.status === 'COMPLETED', 'customer sees status COMPLETED', customerReq?.status);
//     check(customerReq?.paymentStatus === 'PAID', 'customer still sees paymentStatus PAID');
//     check(typeof customerReq?.completedAt === 'string', 'customer sees completedAt');
//     check(typeof customerReq?.paidAt === 'string', 'customer sees paidAt');

//     // -- Step 13: admin views all statuses ---------------------------------
//     console.log('\n[13] Admin views all payment and pickup statuses');
//     const adminPayments = await admin.request('GET', '/api/v1/admin/payments');
//     must(adminPayments.status === 200, 'admin payments list (200)', adminPayments);
//     const adminPaymentList = (
//       adminPayments.body as { data?: { payments?: Array<Record<string, unknown>> } }
//     ).data?.payments ?? [];
//     const adminSeesOurPayment = adminPaymentList.find(
//       (p) => p.stripeCheckoutSessionId === sessionId
//     );
//     check(!!adminSeesOurPayment, 'admin sees the payment record');
//     check(adminSeesOurPayment?.status === 'PAID', 'admin sees payment status PAID');
//     check(!!adminSeesOurPayment?.paidAt, 'admin sees paidAt');

//     const adminPaidOnly = await admin.request('GET', '/api/v1/admin/payments?status=PAID');
//     const paidOnlyList = (
//       adminPaidOnly.body as { data?: { payments?: Array<Record<string, unknown>> } }
//     ).data?.payments ?? [];
//     check(
//       paidOnlyList.some((p) => p.stripeCheckoutSessionId === sessionId),
//       'admin status=PAID filter includes payment'
//     );
//     check(
//       paidOnlyList.every((p) => p.status === 'PAID'),
//       'admin status=PAID filter only returns PAID'
//     );

//     const adminFailedOnly = await admin.request('GET', '/api/v1/admin/payments?status=FAILED');
//     const failedOnlyList = (
//       adminFailedOnly.body as { data?: { payments?: Array<Record<string, unknown>> } }
//     ).data?.payments ?? [];
//     check(
//       !failedOnlyList.some((p) => p.stripeCheckoutSessionId === sessionId),
//       'admin status=FAILED filter excludes payment'
//     );

//     const adminBadStatus = await admin.request('GET', '/api/v1/admin/payments?status=NOPE');
//     check(adminBadStatus.status === 400, 'admin invalid status filter rejected (400)', adminBadStatus.status);

//     const adminSearch = await admin.request(
//       'GET',
//       `/api/v1/admin/payments?search=${encodeURIComponent(requestId)}`
//     );
//     const searchList = (
//       adminSearch.body as { data?: { payments?: Array<Record<string, unknown>> } }
//     ).data?.payments ?? [];
//     check(
//       searchList.some((p) => p.stripeCheckoutSessionId === sessionId),
//       'admin search by request id finds payment'
//     );

//     const adminRequests = await admin.request(
//       'GET',
//       '/api/v1/admin/requests?status=COMPLETED&paymentStatus=PAID'
//     );
//     must(adminRequests.status === 200, 'admin requests list with combined filters (200)', adminRequests);
//     const adminRequestList = (
//       adminRequests.body as { data?: { requests?: Array<Record<string, unknown>> } }
//     ).data?.requests ?? [];
//     check(
//       adminRequestList.some((r) => r.id === requestId),
//       'admin sees COMPLETED + PAID pickup request'
//     );

//     const anonPayments = await anon.request('GET', '/api/v1/admin/payments');
//     check(anonPayments.status === 401, 'anonymous admin payments request (401)', anonPayments.status);
//     const customerAdminPayments = await customer.request('GET', '/api/v1/admin/payments');
//     check(customerAdminPayments.status === 403, 'customer blocked from admin payments (403)', customerAdminPayments.status);
//     const operatorAdminPayments = await operator1.request('GET', '/api/v1/admin/payments');
//     check(operatorAdminPayments.status === 403, 'operator blocked from admin payments (403)', operatorAdminPayments.status);
//   } finally {
//     // -- Cleanup: drop the isolated test DB and stop the server ------------
//     try {
//       await getDB().dropDatabase();
//       console.log(`\nTest database "${TEST_DB}" dropped.`);
//     } catch (cleanupError) {
//       console.warn(`Warning: could not drop test database: ${String(cleanupError)}`);
//     }
//     await new Promise<void>((resolve) => server.close(() => resolve()));
//     await closeDB();
//   }

//   console.log(`\n=== Results: ${passed} passed, ${failures.length} failed ===`);
//   if (failures.length > 0) {
//     console.log('\nFailed checks:');
//     for (const failure of failures) console.log(`  - ${failure}`);
//     process.exitCode = 1;
//   }
// };

// main().catch((error) => {
//   console.error('\nE2E test aborted:', error instanceof Error ? error.message : error);
//   if (error instanceof Error && error.stack) console.error(error.stack);
//   process.exitCode = 1;
// });
