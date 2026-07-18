import crypto from "crypto";
import Razorpay from "razorpay";
import { env } from "../../config/env.js";

let client: Razorpay | null = null;
export function razorpayClient(): Razorpay | null {
  if (!env.razorpay.enabled) return null;
  if (!client) {
    client = new Razorpay({ key_id: env.razorpay.keyId, key_secret: env.razorpay.keySecret });
  }
  return client;
}

// Verify the checkout signature server-side — never trust the client.
export function verifySignature(orderId: string, paymentId: string, signature: string): boolean {
  if (!env.razorpay.enabled) return false;
  const expected = crypto
    .createHmac("sha256", env.razorpay.keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
  // timing-safe compare
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
