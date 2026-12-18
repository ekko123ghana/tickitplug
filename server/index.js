"use strict";

const crypto = require("node:crypto");
const express = require("express");
const admin = require("firebase-admin");

const PORT = Number(process.env.PORT) || 3000;
const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY;
const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;

if (!PAYSTACK_SECRET_KEY) {
  throw new Error("PAYSTACK_SECRET_KEY is required.");
}
if (!serviceAccountJson) {
  throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON is required.");
}

admin.initializeApp({
  credential: admin.credential.cert(JSON.parse(serviceAccountJson))
});

const db = admin.firestore();
const app = express();
const paystackBaseUrl = "https://api.paystack.co";

app.use((req, res, next) => {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Paystack-Signature");
  res.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  return next();
});

function sendError(res, status, message) {
  return res.status(status).json({ error: message });
}

function isValidString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

async function requireFirebaseUser(req, res, next) {
  const authorization = req.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) return sendError(res, 401, "A Firebase ID token is required.");

  try {
    req.firebaseUser = await admin.auth().verifyIdToken(match[1]);
    return next();
  } catch (error) {
    console.error("Firebase ID token verification failed.", error);
    return sendError(res, 401, "The Firebase ID token is invalid or expired.");
  }
}

async function paystackRequest(path, payload) {
  const response = await fetch(`${paystackBaseUrl}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${PAYSTACK_SECRET_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result || result.status !== true) {
    const message = result && isValidString(result.message)
      ? result.message
      : `Paystack request failed with status ${response.status}.`;
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  return result.data;
}

function orderTotalPesewas(order) {
  const price = Number(order.priceGHS);
  const quantity = Number(order.qty);
  if (!Number.isFinite(price) || price <= 0 || !Number.isInteger(quantity) || quantity <= 0) {
    return null;
  }
  const amount = Math.round(price * quantity * 100);
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

function isValidWebhookSignature(rawBody, signature) {
  if (!Buffer.isBuffer(rawBody) || !isValidString(signature)) return false;
  const expected = crypto
    .createHmac("sha512", PAYSTACK_SECRET_KEY)
    .update(rawBody)
    .digest("hex");
  const supplied = Buffer.from(signature, "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  return supplied.length === expectedBuffer.length &&
    crypto.timingSafeEqual(supplied, expectedBuffer);
}

async function handleChargeSuccess(data) {
  const metadata = data.metadata || {};
  const orderId = isValidString(metadata.orderId) ? metadata.orderId : "";
  if (!orderId || !isValidString(data.reference)) {
    throw new Error("Successful charge webhook is missing its order reference.");
  }

  const orderRef = db.collection("orders").doc(orderId);
  const listingId = metadata.listingId;
  if (!isValidString(listingId)) {
    throw new Error("Successful charge webhook is missing its listing ID.");
  }
  const listingRef = db.collection("listings").doc(listingId);

  await db.runTransaction(async (transaction) => {
    const [orderSnapshot, listingSnapshot] = await Promise.all([
      transaction.get(orderRef),
      transaction.get(listingRef)
    ]);
    if (!orderSnapshot.exists || !listingSnapshot.exists) {
      throw new Error("The referenced order or listing does not exist.");
    }

    const order = orderSnapshot.data();
    const listing = listingSnapshot.data();
    const expectedAmount = Number(order.paymentAmountPesewas) || orderTotalPesewas(order);
    if (
      order.listingId !== listingId ||
      order.paymentReference !== data.reference ||
      !expectedAmount ||
      expectedAmount !== orderTotalPesewas(order) ||
      Number(data.amount) !== expectedAmount ||
      data.currency !== "GHS" ||
      data.status !== "success" ||
      (metadata.buyerUid && metadata.buyerUid !== order.buyerUid)
    ) {
      throw new Error("Successful charge details do not match the stored order.");
    }
    if (order.stage === "paid" || order.stage === "completed") return;
    if (order.stage !== "confirmed") {
      throw new Error("The order is not confirmed for payment.");
    }
    if (listing.activeOrderId !== orderId) {
      throw new Error("The listing is no longer locked to this order.");
    }

    const now = Date.now();
    transaction.update(orderRef, {
      stage: "paid",
      paymentStatus: "paid",
      paymentAmountPesewas: expectedAmount,
      paidAt: now,
      updatedAt: now
    });
    transaction.update(listingRef, {
      status: "reserved",
      sold: false,
      activeOrderId: orderId,
      reservedUntil: null,
      updatedAt: now
    });
  });
}

async function handleTransferUpdate(event, data) {
  const metadata = data.metadata || {};
  const orderId = isValidString(metadata.orderId)
    ? metadata.orderId
    : (isValidString(data.reference) ? data.reference.replace(/^payout_/, "") : "");
  if (!orderId) throw new Error("Transfer webhook is missing its order reference.");

  const orderRef = db.collection("orders").doc(orderId);
  await db.runTransaction(async (transaction) => {
    const orderSnapshot = await transaction.get(orderRef);
    if (!orderSnapshot.exists) throw new Error("The referenced payout order does not exist.");
    const order = orderSnapshot.data();
    if (!isValidString(order.payoutReference) || order.payoutReference !== data.reference) {
      throw new Error("Transfer reference does not match the stored payout.");
    }
    if (
      Number.isFinite(Number(order.payoutAmountPesewas)) &&
      Number(data.amount) !== Number(order.payoutAmountPesewas)
    ) {
      throw new Error("Transfer amount does not match the stored payout.");
    }
    if (
      order.payoutStatus === "reversed" ||
      (order.payoutStatus === "success" && event !== "transfer.reversed")
    ) {
      return;
    }

    let listingRef = null;
    let listingSnapshot = null;
    if (event === "transfer.success") {
      if (!isValidString(order.listingId)) {
        throw new Error("Completed payout order is missing its listing.");
      }
      listingRef = db.collection("listings").doc(order.listingId);
      listingSnapshot = await transaction.get(listingRef);
      if (
        !listingSnapshot.exists ||
        listingSnapshot.data().activeOrderId !== orderId
      ) {
        throw new Error("The listing is no longer locked to this payout order.");
      }
    }

    const statusByEvent = {
      "transfer.success": "success",
      "transfer.failed": "failed",
      "transfer.reversed": "reversed"
    };
    const payoutStatus = statusByEvent[event];
    const now = Date.now();
    const updates = {
      payoutStatus,
      payoutTransferCode: data.transfer_code || null,
      payoutUpdatedAt: now,
      updatedAt: now
    };
    if (event === "transfer.success") {
      updates.stage = "completed";
      updates.completedAt = now;
      const remainingQty = Math.max(0, Number(listingSnapshot.data().qty) || 0);
      const soldOut = remainingQty === 0;
      transaction.update(listingRef, {
        sold: soldOut,
        status: soldOut ? "sold" : "active",
        activeOrderId: null,
        reservationToken: null,
        reservedUntil: null,
        reservedQty: 0,
        updatedAt: now
      });
    }
    transaction.update(orderRef, updates);
  });
}

app.post(
  "/webhooks/paystack",
  express.raw({ type: "application/json", limit: "1mb" }),
  async (req, res) => {
    if (!isValidWebhookSignature(req.body, req.get("x-paystack-signature"))) {
      return sendError(res, 401, "Invalid Paystack webhook signature.");
    }

    let eventData;
    try {
      eventData = JSON.parse(req.body.toString("utf8"));
    } catch (error) {
      return sendError(res, 400, "Invalid webhook JSON.");
    }

    try {
      if (eventData.event === "charge.success") {
        await handleChargeSuccess(eventData.data || {});
      } else if ([
        "transfer.success",
        "transfer.failed",
        "transfer.reversed"
      ].includes(eventData.event)) {
        await handleTransferUpdate(eventData.event, eventData.data || {});
      }
      return res.status(200).json({ received: true });
    } catch (error) {
      console.error("Unable to process Paystack webhook.", error);
      return sendError(res, 500, "Paystack webhook processing failed.");
    }
  }
);

app.use(express.json({ limit: "100kb" }));

app.post("/initialize-payment", requireFirebaseUser, async (req, res) => {
  const { amount, email, orderId, listingId } = req.body || {};
  if (
    !Number.isSafeInteger(amount) ||
    amount <= 0 ||
    !isValidString(email) ||
    !isValidString(orderId) ||
    !isValidString(listingId)
  ) {
    return sendError(res, 400, "amount (pesewas), email, orderId, and listingId are required.");
  }
  if (!req.firebaseUser.email || email.trim().toLowerCase() !== req.firebaseUser.email.toLowerCase()) {
    return sendError(res, 403, "Use the email address on your signed-in Firebase account.");
  }
  if (req.firebaseUser.email_verified !== true) {
    return sendError(res, 403, "Verify your Firebase account email before paying.");
  }

  const orderRef = db.collection("orders").doc(orderId);
  const listingRef = db.collection("listings").doc(listingId);
  try {
    const reference = `payment_${orderId}_${crypto.randomBytes(6).toString("hex")}`;
    const initialization = await db.runTransaction(async (transaction) => {
      const conflict = (reason, error, details = {}) => ({
        error,
        status: 409,
        reason,
        ...details
      });
      const [orderSnapshot, listingSnapshot] = await Promise.all([
        transaction.get(orderRef),
        transaction.get(listingRef)
      ]);
      if (!orderSnapshot.exists) return { error: "Order not found.", status: 404 };
      if (!listingSnapshot.exists) return { error: "Listing not found.", status: 404 };

      const order = orderSnapshot.data();
      const listing = listingSnapshot.data();
      const expectedAmount = orderTotalPesewas(order);
      if (order.buyerUid !== req.firebaseUser.uid) {
        return conflict("buyer_mismatch", "Only the buyer on this order can initialize payment.");
      }
      if (order.listingId !== listingId) {
        return conflict("listing_mismatch", "The listing does not match this order.");
      }
      if (order.paymentStatus === "paid") {
        return conflict("already_paid", "This order has already been paid.");
      }
      if (order.stage !== "confirmed") {
        return conflict("order_not_confirmed", "The order must be confirmed before payment.");
      }
      if (!expectedAmount) {
        return conflict("invalid_order_amount", "The order amount is invalid.");
      }
      if (amount !== expectedAmount) {
        return conflict("amount_mismatch", "The received amount does not match the order.", {
          expectedAmount,
          receivedAmount: amount
        });
      }

      const activeOrderId = isValidString(listing.activeOrderId) ? listing.activeOrderId : "";
      const ownsReservationToken =
        isValidString(order.reservationToken) &&
        listing.reservationToken === order.reservationToken;
      if (activeOrderId && activeOrderId !== orderId) {
        return conflict("listing_already_locked", "The listing is locked by another order.");
      }
      if (activeOrderId !== orderId && !ownsReservationToken) {
        return conflict("active_order_conflict", "This order no longer owns the listing lock.");
      }
      if (Number(listing.priceGHS) !== Number(order.priceGHS)) {
        return conflict("listing_price_mismatch", "The listing price no longer matches the order.");
      }
      if (listing.sellerUid === req.firebaseUser.uid) {
        return conflict("seller_cannot_buy", "The seller cannot initialize payment for their own listing.");
      }
      if (order.paymentStatus === "pending" && order.paymentAuthorizationUrl) {
        return {
          authorizationUrl: order.paymentAuthorizationUrl,
          reference: order.paymentReference
        };
      }
      if (order.paymentStatus === "initializing") {
        return conflict("payment_initializing", "Payment initialization is already in progress.");
      }

      transaction.update(orderRef, {
        paymentStatus: "initializing",
        paymentReference: reference,
        paymentAmountPesewas: expectedAmount,
        updatedAt: Date.now()
      });
      return {
        reference,
        expectedAmount
      };
    });
    if (initialization.error) {
      const { status, ...body } = initialization;
      return res.status(status).json(body);
    }
    if (initialization.authorizationUrl) {
      return res.json({
        authorizationUrl: initialization.authorizationUrl,
        reference: initialization.reference
      });
    }
    const { expectedAmount } = initialization;

    const currentUrl = new URL(req.get("origin") || "https://example.invalid");
    const callbackUrl = new URL("/tickitplug/checkout.html", currentUrl.origin);
    callbackUrl.searchParams.set("orderId", orderId);

    try {
      const payment = await paystackRequest("/transaction/initialize", {
        email: email.trim(),
        amount: expectedAmount,
        currency: "GHS",
        reference,
        channels: ["mobile_money"],
        callback_url: callbackUrl.toString(),
        metadata: { orderId, listingId, buyerUid: req.firebaseUser.uid }
      });
      await db.runTransaction(async (transaction) => {
        const freshOrderSnapshot = await transaction.get(orderRef);
        if (!freshOrderSnapshot.exists) return;
        const freshOrder = freshOrderSnapshot.data();
        if (
          freshOrder.paymentStatus === "initializing" &&
          freshOrder.paymentReference === reference
        ) {
          transaction.update(orderRef, {
            paymentStatus: "pending",
            paymentAuthorizationUrl: payment.authorization_url,
            updatedAt: Date.now()
          });
        }
      });
      return res.json({
        authorizationUrl: payment.authorization_url,
        reference: payment.reference
      });
    } catch (error) {
      await db.runTransaction(async (transaction) => {
        const freshOrderSnapshot = await transaction.get(orderRef);
        if (!freshOrderSnapshot.exists) return;
        const freshOrder = freshOrderSnapshot.data();
        if (
          freshOrder.paymentStatus === "initializing" &&
          freshOrder.paymentReference === reference
        ) {
          transaction.update(orderRef, {
            paymentStatus: "failed",
            paymentError: error.message,
            updatedAt: Date.now()
          });
        }
      });
      console.error("Paystack payment initialization failed.", error);
      return sendError(res, 502, "Paystack could not initialize this payment.");
    }
  } catch (error) {
    console.error("Payment initialization failed.", error);
    return sendError(res, 500, "Payment could not be initialized.");
  }
});

app.post("/create-recipient", requireFirebaseUser, async (req, res) => {
  if (req.firebaseUser.email_verified !== true) {
    return sendError(res, 403, "Verify your Firebase account email before setting up payouts.");
  }
  const { name, phoneNumber, network } = req.body || {};
  const normalizedPhone = typeof phoneNumber === "string" ? phoneNumber.trim() : "";
  const allowedNetworks = new Set(["MTN", "VOD", "ATL"]);
  if (
    !isValidString(name) ||
    !/^(?:\+?233\d{9}|0\d{9})$/.test(normalizedPhone) ||
    !allowedNetworks.has(network)
  ) {
    return sendError(res, 400, "Provide a recipient name, valid Ghana mobile number, and supported network.");
  }

  try {
    const userRef = db.collection("users").doc(req.firebaseUser.uid);
    const userSnapshot = await userRef.get();
    const existing = userSnapshot.exists ? userSnapshot.data() : {};
    const mobileMoneyDetailsHash = crypto
      .createHash("sha256")
      .update(JSON.stringify([name.trim(), normalizedPhone, network]))
      .digest("hex");
    if (
      existing.recipient_code &&
      existing.mobileMoneyDetailsHash === mobileMoneyDetailsHash
    ) {
      return res.json({ recipientCode: existing.recipient_code });
    }

    const recipient = await paystackRequest("/transferrecipient", {
      type: "mobile_money",
      name: name.trim(),
      account_number: normalizedPhone,
      bank_code: network,
      currency: "GHS"
    });
    await userRef.set({
      uid: req.firebaseUser.uid,
      recipient_code: recipient.recipient_code,
      mobileMoneyDetailsHash,
      updatedAt: Date.now()
    }, { merge: true });
    return res.json({ recipientCode: recipient.recipient_code });
  } catch (error) {
    console.error("Unable to create the Paystack mobile money recipient.", error);
    return sendError(res, 502, "The mobile money payout recipient could not be saved.");
  }
});

app.post("/release-payout", requireFirebaseUser, async (req, res) => {
  const { orderId } = req.body || {};
  if (!isValidString(orderId)) return sendError(res, 400, "orderId is required.");

  const orderRef = db.collection("orders").doc(orderId);
  try {
    const orderSnapshot = await orderRef.get();
    if (!orderSnapshot.exists) return sendError(res, 404, "Order not found.");
    const order = orderSnapshot.data();
    if (order.buyerUid !== req.firebaseUser.uid) {
      return sendError(res, 403, "Only the buyer on this order can confirm receipt.");
    }
    if (order.stage !== "paid" || order.paymentStatus !== "paid") {
      return sendError(res, 409, "Payout is only available after payment is confirmed.");
    }
    if (order.payoutStatus === "success") {
      return res.json({ status: "success", reference: order.payoutReference });
    }
    if (order.payoutStatus === "manual_payout_required") {
      return res.status(202).json({
        status: "manual_payout_required",
        reference: order.payoutReference,
        message: order.payoutAdminMessage ||
          "Paystack starter business accounts cannot initiate third-party payouts. Support/admin must arrange this seller payout manually."
      });
    }
    if (order.payoutStatus === "processing" || order.payoutStatus === "pending") {
      return res.json({ status: order.payoutStatus, reference: order.payoutReference });
    }
    if (order.payoutStatus === "failed" || order.payoutStatus === "reversed") {
      return sendError(res, 409, "This payout needs support review before another transfer.");
    }

    if (!isValidString(order.listingId)) {
      return sendError(res, 409, "The order is missing its seller listing.");
    }
    const listingSnapshot = await db.collection("listings").doc(order.listingId).get();
    const sellerUid = listingSnapshot.exists ? listingSnapshot.data().sellerUid : "";
    if (!isValidString(sellerUid) || sellerUid === req.firebaseUser.uid) {
      return sendError(res, 409, "The seller account for this order is invalid.");
    }
    const sellerRef = db.collection("users").doc(sellerUid);
    const sellerSnapshot = await sellerRef.get();
    const recipientCode = sellerSnapshot.exists
      ? sellerSnapshot.data().recipient_code
      : "";
    if (!isValidString(recipientCode)) {
      return sendError(res, 409, "The seller has not configured a mobile money payout recipient.");
    }

    const paidAmount = orderTotalPesewas(order);
    if (
      !Number.isSafeInteger(paidAmount) ||
      paidAmount <= 0 ||
      Number(order.paymentAmountPesewas) !== paidAmount
    ) {
      return sendError(res, 409, "The confirmed payment amount is invalid.");
    }
    const sellerSharePesewas = Math.round(paidAmount * 0.9);
    const reference = `payout_${orderId}`;
    const now = Date.now();

    await db.runTransaction(async (transaction) => {
      const freshOrderSnapshot = await transaction.get(orderRef);
      if (!freshOrderSnapshot.exists) throw new Error("Order not found.");
      const freshOrder = freshOrderSnapshot.data();
      if (
        freshOrder.buyerUid !== req.firebaseUser.uid ||
        freshOrder.stage !== "paid" ||
        freshOrder.paymentStatus !== "paid" ||
        freshOrder.payoutStatus
      ) {
        throw new Error("Order is no longer eligible for payout.");
      }
      transaction.update(orderRef, {
        buyerReceiptConfirmedAt: now,
        payoutStatus: "processing",
        payoutReference: reference,
        payoutAmountPesewas: sellerSharePesewas,
        payoutUpdatedAt: now,
        updatedAt: now
      });
    });

    try {
      const transfer = await paystackRequest("/transfer", {
        source: "balance",
        amount: sellerSharePesewas,
        currency: "GHS",
        recipient: recipientCode,
        reference,
        reason: `Ticket resale payout for ${orderId}`,
        metadata: { orderId, sellerUid }
      });
      await db.runTransaction(async (transaction) => {
        const freshOrderSnapshot = await transaction.get(orderRef);
        if (!freshOrderSnapshot.exists) return;
        const freshOrder = freshOrderSnapshot.data();
        if (
          freshOrder.payoutStatus === "processing" &&
          freshOrder.payoutReference === reference
        ) {
          transaction.update(orderRef, {
            payoutStatus: "pending",
            payoutTransferCode: transfer.transfer_code || null,
            payoutUpdatedAt: Date.now(),
            updatedAt: Date.now()
          });
        }
      });
      return res.status(202).json({ status: "pending", reference });
    } catch (error) {
      const manualPayoutRequired =
        error.status === 400 &&
        error.message === "You cannot initiate third party payouts as a starter business";
      const payoutAdminMessage =
        "Paystack starter business accounts cannot initiate third-party payouts. Support/admin must arrange this seller payout manually.";
      await db.runTransaction(async (transaction) => {
        const freshOrderSnapshot = await transaction.get(orderRef);
        if (!freshOrderSnapshot.exists) return;
        const freshOrder = freshOrderSnapshot.data();
        if (
          freshOrder.payoutStatus === "processing" &&
          freshOrder.payoutReference === reference
        ) {
          const updates = {
            payoutStatus: manualPayoutRequired ? "manual_payout_required" : "failed",
            payoutError: error.message,
            payoutUpdatedAt: Date.now(),
            updatedAt: Date.now()
          };
          if (manualPayoutRequired) {
            updates.payoutAdminMessage = payoutAdminMessage;
          }
          transaction.update(orderRef, updates);
        }
      });
      if (manualPayoutRequired) {
        console.warn("Paystack requires manual seller payout processing.", { orderId, reference });
        return res.status(202).json({
          status: "manual_payout_required",
          reference,
          message: payoutAdminMessage
        });
      }
      console.error("Paystack payout transfer failed.", error);
      return sendError(res, 502, "Paystack could not start the seller payout.");
    }
  } catch (error) {
    if (error.message === "Order is no longer eligible for payout.") {
      return sendError(res, 409, error.message);
    }
    console.error("Unable to release seller payout.", error);
    return sendError(res, 500, "Seller payout could not be released.");
  }
});

app.get("/health", (req, res) => res.json({ status: "ok" }));

app.listen(PORT, () => {
  console.log(`TickitPlug backend listening on port ${PORT}.`);
});
