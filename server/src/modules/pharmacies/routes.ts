import { Router } from "express";
import { pharmacyService } from "./service";

const router = Router();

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
    const { lng, lat, distance } = req.query;
    if (!lng || !lat) {
      return res.status(400).json({ message: "Longitude and latitude are required" });
    }

    const pharmacies = await pharmacyService.findNearby(
      parseFloat(lng as string),
      parseFloat(lat as string),
      distance ? parseInt(distance as string) : undefined
    );
    res.json(pharmacies);
  } catch (error) {
    next(error);
  }
});

export default router;
