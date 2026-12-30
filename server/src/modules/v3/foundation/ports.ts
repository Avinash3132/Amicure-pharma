import { PortalError } from "@amicure/shared";
import { randomUUID } from "node:crypto";
import { OcrJob, RxRevision } from "./models";
import { requireFeature } from "./policy";
// Implementations run behind the backend. No browser supplies an object key, worker URL or provider identity.
export interface OcrProcessor {
  extract(input: {
    privateKey: string;
    revisionId: string;
    extraction: number;
    signal: AbortSignal;
  }): Promise<{ privateResultRef: string }>;
}
export async function processNextOcr(processor: OcrProcessor) {
  await requireFeature("ocr");
  const now = new Date(),
    lease = randomUUID();
  await OcrJob.updateMany(
    { state: "PROCESSING", leaseUntil: { $lte: now }, attempts: { $gte: 3 } },
    {
      $set: { state: "FAILED", failure: "TIMEOUT" },
      $unset: { leaseOwner: 1 },
      $inc: { version: 1 },
    },
  );
  const job = await OcrJob.findOneAndUpdate(
    {
      disposition: "NORMAL",
      attempts: { $lt: 3 },
      $or: [
        { state: "QUEUED" },
        { state: "PROCESSING", leaseUntil: { $lte: now } },
      ],
    },
    {
      $set: {
        state: "PROCESSING",
        leaseOwner: lease,
        leaseUntil: new Date(+now + 65000),
      },
      $inc: { version: 1, attempts: 1 },
    },
    { sort: { createdAt: 1 }, new: true },
  );
  if (!job) return false;
  const filter = {
    _id: job._id,
    version: job.version,
    leaseOwner: lease,
    disposition: "NORMAL",
    state: "PROCESSING",
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const controller = new AbortController();
  try {
    const rx = await RxRevision.findById(job.rxRevision).select("+storageKey");
    if (!rx) throw new Error("UNSUPPORTED");
    const output = await Promise.race([
      processor.extract({
        privateKey: rx.storageKey,
        revisionId: String(rx._id),
        extraction: job.extraction,
        signal: controller.signal,
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error("TIMEOUT"));
        }, 60000);
      }),
    ]);
    if (
      !output.privateResultRef.startsWith(
        `extractions/${rx._id}/${job.extraction}/`,
      ) ||
      output.privateResultRef.includes("..") ||
      output.privateResultRef.length > 256
    )
      throw new Error("INVALID_OUTPUT");
    await OcrJob.updateOne(filter, {
      $set: { state: "SUCCEEDED", resultRef: output.privateResultRef },
      $unset: { leaseOwner: 1, leaseUntil: 1 },
      $inc: { version: 1 },
    });
  } catch (e) {
    const code =
      e instanceof Error &&
      ["TIMEOUT", "UNSUPPORTED", "INVALID_OUTPUT"].includes(e.message)
        ? e.message
        : "UNAVAILABLE";
    await OcrJob.updateOne(filter, {
      $set: { state: "FAILED", failure: code },
      $unset: { leaseOwner: 1, leaseUntil: 1 },
      $inc: { version: 1 },
    });
  } finally {
    clearTimeout(timer);
  }
  return true;
}
export interface ConsultationProvider {
  directory(): Promise<
    readonly { professionalId: string; registryRef: string }[]
  >;
  availability(
    professionalId: string,
  ): Promise<readonly { slot: string; startsAt: Date }[]>;
  book(input: {
    patient: string;
    professionalId: string;
    slot: string;
    idempotencyKey: string;
  }): Promise<{ appointmentRef: string }>;
  cancel(appointmentRef: string, key: string): Promise<void>;
  status(appointmentRef: string): Promise<string>;
  join(
    appointmentRef: string,
    patient: string,
  ): Promise<{ token: string; expiresAt: Date }>;
  verifiedEvent(
    raw: Buffer,
    headers: Record<string, string>,
  ): Promise<{
    eventId: string;
    issuedAt: Date;
    appointmentRef: string;
    patient: string;
    doctor: string;
    revision: number;
    privateDocumentRef: string;
  }>;
}
export function consultationProvider(): ConsultationProvider {
  throw new PortalError(
    "PROVIDER_NOT_CONFIGURED",
    "Verified consultation partner is unavailable.",
  );
}
