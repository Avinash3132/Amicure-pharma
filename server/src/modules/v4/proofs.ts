import { createHmac } from "node:crypto";
import { unavailable } from "./policy";
export function collectionProof(ref: string, leg: "pickup" | "handover") {
  const key = process.env.COMMUNITY_PROOF_KEY;
  if (!key || key.length < 32) throw unavailable();
  return createHmac("sha256", key)
    .update(leg + ":" + ref)
    .digest("hex")
    .slice(0, 16);
}
