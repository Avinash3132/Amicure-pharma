import { Router } from "express";
import { resolveRoutesWithMaps } from "../../providers/maps";
import { Inventory } from "../inventory/model";
import { pharmacyService } from "./service";

const router = Router();

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}

// Onboarding
router.post("/", async (req, res, next) => {
  try {
    const pharmacy = await pharmacyService.createPharmacy(req.body);
    res.status(201).json(pharmacy);
  } catch (error) {
    next(error);
  }
});

// Nearby search
router.get("/nearby", async (req, res, next) => {
  try {
    const { lng, lat, distance, radius, medicineIds, pinCode } = req.query;
    if (!lng || !lat) {
      return res.status(400).json({ message: "Longitude and latitude are required" });
    }

    const parsedLat = parseFloat(lat as string);
    const parsedLng = parseFloat(lng as string);
    const maxDistanceMeters = radius
      ? Math.round(parseFloat(radius as string) * 1000)
      : distance
        ? parseInt(distance as string, 10)
        : 5000;

    let pharmacies = await pharmacyService.findNearby(parsedLng, parsedLat, maxDistanceMeters);
    if (typeof pinCode === "string" && pinCode.trim()) {
      pharmacies = pharmacies.filter((p) => p.address?.zipCode === pinCode.trim());
    }

    const medIds =
      typeof medicineIds === "string" && medicineIds.trim().length > 0
        ? medicineIds
            .split(",")
            .map((id) => id.trim())
            .filter(Boolean)
        : [];

    const inventoryRows =
      medIds.length > 0 && pharmacies.length > 0
        ? await Inventory.find({
            pharmacyId: { $in: pharmacies.map((p) => p._id) },
            medicineId: { $in: medIds },
          }).lean()
        : [];

    const destinations = pharmacies.map((p) => {
      const [storeLng, storeLat] = p.location?.coordinates ?? [parsedLng, parsedLat];
      return { lat: storeLat, lng: storeLng };
    });
    const routeMetrics = await resolveRoutesWithMaps(
      { lat: parsedLat, lng: parsedLng },
      destinations,
      "TWO_WHEELER",
    );

    const data = pharmacies.map((p, index) => {
      const [storeLng, storeLat] = p.location?.coordinates ?? [parsedLng, parsedLat];
      const metric = routeMetrics[index] ?? null;
      const distanceKm = Number(
        (metric
          ? metric.distanceMeters / 1000
          : haversineKm(parsedLat, parsedLng, storeLat, storeLng)
        ).toFixed(2),
      );
      const etaMinutes = metric
        ? Math.max(15, Math.ceil(metric.durationSeconds / 60) + 10)
        : Math.max(15, Math.ceil(distanceKm * 6) + 10);
      const etaSource = metric ? ("google" as const) : ("haversine" as const);

      const storeInv = inventoryRows.filter((row) => row.pharmacyId.toString() === p._id.toString());
      const medicinesStock = medIds.map((medId) => {
        const match = storeInv.find((row) => row.medicineId.toString() === medId);
        const availableQty = match ? Math.max(0, match.stockQuantity - match.reservedQuantity) : 0;
        return {
          medicineId: medId,
          inStock: availableQty > 0,
          availableQty,
          price: match?.price ?? 0,
        };
      });

      const allMedicinesAvailable =
        medIds.length === 0 || medicinesStock.every((entry) => entry.inStock);
      const totalPrice = medicinesStock.reduce((sum, entry) => sum + entry.price, 0);

      return {
        _id: p._id.toString(),
        name: p.name,
        licenceNo: p.licenseNumber,
        location: p.location,
        pinCode: p.address?.zipCode ?? "",
        status: p.status === "active" ? "APPROVED" : p.status.toUpperCase(),
        serviceable: p.status === "active",
        distanceKm,
        etaMinutes,
        etaSource,
        medicinesStock,
        allMedicinesAvailable,
        totalPrice,
      };
    });

    res.json({ data });
  } catch (error) {
    next(error);
  }
});

export default router;
