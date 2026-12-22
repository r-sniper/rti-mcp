import qrDecoder from "jsqr";
import { PNG } from "pngjs";

// Accept only a UPI payment for the standard application fee with a transaction reference.
export function readUpiPayment(bytes: Buffer) {
  const { data, width, height } = PNG.sync.read(bytes);
  const payload = qrDecoder.default(new Uint8ClampedArray(data), width, height)?.data;
  if (!payload?.startsWith("upi://pay?")) return;
  const params = new URLSearchParams(payload.slice("upi://pay?".length));
  const keys = [...params.keys()].map((key) => key.toLowerCase());
  if (new Set(keys).size !== keys.length || !["pa", "am", "cu", "tr"].every((key) => params.has(key))) return;
  const payee = params.get("pa")!;
  const reference = params.get("tr")!;
  if (!/^[a-z0-9._-]+@[a-z0-9.-]+$/i.test(payee) || !/^[a-z0-9._-]{6,80}$/i.test(reference)) return;
  if (params.get("cu") !== "INR" || !/^10(?:\.0{1,2})?$/.test(params.get("am")!)) return;
  return { payee, reference };
}
