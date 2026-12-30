import mongoose from "mongoose";
import { communityMigration } from "../server/src/modules/v4/migration";
import { Partner, Zone, Work } from "../server/src/modules/v4/models";
import {
  V4Donation,
  V4SosIncident,
  V4AyushItem,
} from "../server/src/modules/v2/customer/v4/models";
import { PharmacyAccount } from "../server/src/modules/v2/pharmacist/models";
export async function seedCommunityTraining(storeId?: string) {
  if (process.env.NODE_ENV !== "development" && process.env.NODE_ENV !== "test")
    throw Error("Synthetic fixtures need an isolated development database.");
  const store = storeId ?? "660000000000000000000001",
    patient = "660000000000000000000002",
    zone = "211001";
  await communityMigration.up({
    dryRun: false,
    appliedIds: new Set(),
    log: { info() {}, warn() {} },
  });
  await Zone.create({
    _id: zone,
    name: "Prayagraj training zone",
    pilots: ["sos", "donations", "insurance", "ayush", "visits"],
  });
  const expiry = new Date(Date.now() + 86400000 * 45);
  if (storeId)
    await PharmacyAccount.updateOne(
      { storeId },
      { $set: { credentialGoverned: true, credentialValidUntil: expiry } },
    );
  else
    await PharmacyAccount.create({
      phone: "+919000000301",
      name: "Synthetic reviewer",
      storeId: store,
      status: "active",
      role: "pharmacist",
      clinicalApproved: true,
      credentialGoverned: true,
      credentialValidUntil: expiry,
    });
  const [ngo] = await Partner.create([
    {
      _id: "660000000000000000000003",
      kind: "NGO",
      name: "Training collection partner",
      applicant: "training-onboarding",
      reviewer: "training-verifier",
      state: "VERIFIED",
      zone,
      capacity: 2,
      hours: "Training hours",
      expiresAt: expiry,
      evidence: "TRAIN-NGO-1",
    },
    {
      kind: "AMBULANCE",
      name: "Training transport unit",
      applicant: "training-onboarding",
      state: "PENDING",
      zone,
      capacity: 1,
      hours: "All day",
      expiresAt: expiry,
      evidence: "TRAIN-EMS-1",
    },
  ]);
  for (const [i, name] of [
    "Sealed training pack",
    "Uncertain training pack",
    "Unassigned training pack",
  ].entries()) {
    const d = await V4Donation.create({
      patientId: patient,
      idempotencyKey: "sample-pack-" + i,
      medicineName: "Synthetic pack " + (i + 1),
      packDescription: name,
      batchNumber: "TRAIN-" + (i + 1),
      expiryDate: expiry,
      quantity: 1,
      sealIntact: true,
      storageDeclaration:
        i === 1
          ? "Provenance unconfirmed"
          : "Synthetic packaging checklist supplied",
      piiRemovedConfirmed: true,
      status: "SCREENING",
    });
    if (i < 2)
      await Work.create({
        kind: "donation-reviews",
        source: d.id,
        store,
        zone,
        patient,
        partner: ngo.id,
        title: name,
      });
  }
  const item = await V4AyushItem.create({
    code: "TRAIN-CATALOGUE",
    name: "Training catalogue sample",
    classicalReference: "SYNTHETIC-REFERENCE",
    packSize: "1 pack",
    pricePaise: 12000,
    approvalStatus: "SUSPENDED",
  });
  await Work.create({
    kind: "ayush",
    source: item.id,
    store,
    zone,
    title: item.name,
    batch: "TRAIN-04",
    manufacturer: "Synthetic manufacturer",
    expiry,
    evidence: "TRAIN-PRODUCT-4",
  });
  await V4SosIncident.create({
    patientId: patient,
    idempotencyKey: "sample-incident",
    zonePinCode: zone,
    manualAddress: "Synthetic location",
    ambulanceStatus: "REQUESTED",
    doctorStatus: "REQUESTED",
    partnerConfirmed: false,
    familyAlerts: [],
  });
  return { store, zone, ngo: String(ngo._id) };
}
