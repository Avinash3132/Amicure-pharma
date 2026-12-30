import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { getStorageProvider } from "../../../providers";
import { Medicine } from "../../medicines/model";
import { z } from "zod";
import type { OcrProcessor } from "./ports";
const region = z.object({
  text: z.string().max(400),
  confidence: z.number().min(0).max(1),
  box: z.array(z.tuple([z.number(), z.number()])).length(4),
});
const extraction = z.object({
  engine: z.string(),
  transform: z.string(),
  coordinates: z.string(),
  pages: z
    .array(
      z.object({
        page: z.number().int(),
        width: z.number().int(),
        height: z.number().int(),
        regions: z.array(region).max(400),
      }),
    )
    .min(1)
    .max(4),
});
export const localOcrProcessor: OcrProcessor = {
  async extract(input) {
    const python = process.env.HEALTH_OCR_PYTHON;
    if (!python) throw new Error("UNAVAILABLE");
    const storage = getStorageProvider(),
      original = await storage.getObject(input.privateKey);
    if (original.length > 8 * 1024 * 1024) throw new Error("UNSUPPORTED");
    const text = await new Promise<string>((resolve, reject) => {
      const child = execFile(
        python,
        [path.resolve("services/clinical-ocr/extract.py")],
        {
          signal: input.signal,
          timeout: 55000,
          killSignal: "SIGKILL",
          maxBuffer: 1024 * 1024,
          env: {
            PATH: process.env.PATH,
            OPENBLAS_NUM_THREADS: "1",
            OMP_NUM_THREADS: "1",
            PYTHONUTF8: "1",
          },
        },
        (e, stdout) => (e ? reject(new Error("UNAVAILABLE")) : resolve(stdout)),
      );
      child.stdin?.on("error", () => {});
      child.stdin?.end(original);
    });
    const output = extraction.parse(JSON.parse(text));
    // Suggestions are intentionally separate from OCR values. V2 catalog lacks guaranteed structured strength/form.
    const tokens = [
      ...new Set(
        output.pages.flatMap((p) =>
          p.regions.flatMap(
            (r) =>
              r.text.toLowerCase().match(/[\p{L}][\p{L}\p{M}-]{2,35}/gu) ?? [],
          ),
        ),
      ),
    ].slice(0, 40);
    const expressions = tokens.map((t) => new RegExp("^" + t + "$", "i"));
    const candidates = await Medicine.find({
      status: "active",
      isTestData: { $ne: true },
      $or: [
        { name: { $in: expressions } },
        { genericName: { $in: expressions } },
        { composition: { $in: expressions } },
      ],
    })
      .select("name genericName composition packSize")
      .limit(30)
      .lean();
    const key = `extractions/${input.revisionId}/${input.extraction}/${randomUUID()}.json`;
    await storage.putObject({
      key,
      body: Buffer.from(
        JSON.stringify({ ...output, candidates, requiresManualMatch: true }),
      ),
      contentType: "application/json",
    });
    return { privateResultRef: key };
  },
};
