import { Pharmacy, IPharmacy } from "./model";

export class PharmacyService {
  async createPharmacy(data: Partial<IPharmacy>): Promise<IPharmacy> {
    const pharmacy = new Pharmacy(data);
    return await pharmacy.save();
  }

  async findNearby(
    longitude: number,
    latitude: number,
    maxDistanceInMeters: number = 5000
  ): Promise<IPharmacy[]> {
    return await Pharmacy.find({
      location: {
        $near: {
          $geometry: {
            type: "Point",
            coordinates: [longitude, latitude],
          },
          $maxDistance: maxDistanceInMeters,
        },
      },
      status: "active",
    });
  }

  async getPharmacyById(id: string): Promise<IPharmacy | null> {
    return await Pharmacy.findById(id);
  }

  async updatePharmacy(id: string, data: Partial<IPharmacy>): Promise<IPharmacy | null> {
    return await Pharmacy.findByIdAndUpdate(id, data, { new: true });
  }
}

export const pharmacyService = new PharmacyService();
