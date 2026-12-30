import {publishReadiness} from "../../v4/readiness";
import { clinicalTransaction } from "./transaction";
import { healthId, PortalError } from "@amicure/shared";
import { hashRequest } from "../../idempotency/service";
import { V2Prescription, V2Order } from "../../v2/orders/models";
import { basketHash } from "../../v2/pharmacist/service";
import { ReviewLease } from "../../v2/pharmacist/models";
import {
  CallbackReceipt,
  Consultation,
  Credential,
  RxRevision,
} from "./models";
import type { ConsultationProvider } from "./ports";

// Called only by a backend integration after its vetted SDK validates the raw callback. No public route is mounted.
export async function ingestVerifiedAmendment(
  provider: Pick<ConsultationProvider, "verifiedEvent">,
  providerName: string,
  raw: Buffer,
  headers: Record<string, string>,
  prescription: string,
) {
  if (raw.length > 65536)
    throw new PortalError(
      "VALIDATION_ERROR",
      "Callback envelope exceeds its limit.",
    );
  const event = await provider.verifiedEvent(raw, headers);
  if (
    !event.eventId ||
    event.eventId.length > 160 ||
    !Number.isFinite(+event.issuedAt) ||
    Math.abs(Date.now() - Number(event.issuedAt)) > 300000
  )
    throw new PortalError(
      "FORBIDDEN",
      "Callback authentication or freshness unavailable.",
    );
  const binding = hashRequest({
    patient: event.patient,
    doctor: event.doctor,
    appointment: event.appointmentRef,
    doc: event.privateDocumentRef,
    revision: event.revision,
    prescription,
  });
  return clinicalTransaction(async (s) => {
    const key = { provider: providerName, eventId: event.eventId };
    const previous = await CallbackReceipt.findOne(key).session(s);
    if (previous) {
      if (previous.binding !== binding)
        throw new PortalError("CONFLICT", "Callback identity conflict.");
      return previous.state;
    }
    const record = async (state: "QUARANTINED" | "APPLIED") => {
      await CallbackReceipt.create([{ ...key, binding, state }], {
        session: s,
      });
      return state;
    };
    if (
      ![event.patient, event.doctor, prescription].every(
        (v) => healthId.safeParse(v).success,
      ) ||
      !Number.isSafeInteger(event.revision) ||
      event.revision < 1 ||
      event.privateDocumentRef.includes("..") ||
      !event.privateDocumentRef.startsWith(
        "prescriptions/" + event.patient + "/",
      )
    )
      return record("QUARANTINED");
    const consult = await Consultation.findOne({
      providerName,
      boundPrescription: prescription,
      providerRef: event.appointmentRef,
      patient: event.patient,
      doctor: event.doctor,
      state: "COMPLETED",
    }).session(s);
    const verified = await Credential.exists({
      _id: event.doctor,
      kind: "doctor",
      state: "VERIFIED",
      expiresAt: { $gt: new Date() },
    }).session(s);
    const rx = await V2Prescription.findOne({
      _id: prescription,
      customerId: event.patient,
    }).session(s);
    const order =
      rx &&
      (await V2Order.findOne({
        _id: rx.orderId,
        prescriptionId: rx._id,
        customerId: event.patient,
      }).session(s));
    if (!consult || !verified || !rx || !order) return record("QUARANTINED");
    const prev = await RxRevision.findOne({ prescription: rx._id })
      .select("+sourceRef")
      .sort({ revision: -1 })
      .session(s);
    // Each prescription chain belongs to one verified consultation and provider.
    const sourceRef = providerName + "/" + consult._id + "/";
    if (
      prev &&
      (prev.source !== "PROVIDER" || !prev.sourceRef?.startsWith(sourceRef))
    )
      return record("QUARANTINED");
    if (event.revision !== (prev?.revision ?? 0) + 1)
      return record("QUARANTINED");
    const [revision] = await RxRevision.create(
      [
        {
          consultation: consult._id,
          prescription: rx._id,
          revision: event.revision,
          patient: rx.customerId,
          store: order.storeId,
          order: order._id,
          source: "PROVIDER",
          sourceRef: sourceRef + event.revision,
          storageKey: event.privateDocumentRef,
          basketHash: basketHash(order.items),
        },
      ],
      { session: s },
    );
    // Preserve the V2 upload reference before replacing the current document.
    if (!prev)
      await V2Prescription.collection.updateOne(
        { _id: rx._id, originalStorageKey: { $exists: false } },
        { $set: { originalStorageKey: rx.storageKey } },
        { session: s },
      );
    rx.storageKey = event.privateDocumentRef;
    rx.clinicalRevisionId = revision._id;
    rx.status = "PENDING_REVIEW";
    rx.clinicalVerified = false;
    rx.reviewedRevisionId = undefined;
    await rx.save({ session: s });
    await ReviewLease.deleteOne({ _id: rx._id }).session(s);
    await V2Order.updateOne(
      { _id: order._id, version: order.version },
      { $inc: { version: 1 } },
      { session: s },
    );
    await publishReadiness(String(order._id),String(order.storeId),"ON_HOLD",s);
    return record("APPLIED");
  });
}
