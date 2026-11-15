import { ClientSession } from "mongoose";
import { DeliverySlot, IDeliverySlot } from "./model";

export class DeliveryService {
  /**
   * Get all active delivery slots for a specific date
   */
  static async getAvailableSlots(date: Date): Promise<IDeliverySlot[]> {
    // Start of the day
    const startOfDay = new Date(date);
    startOfDay.setHours(0, 0, 0, 0);

    // End of the day
    const endOfDay = new Date(date);
    endOfDay.setHours(23, 59, 59, 999);

    return DeliverySlot.find({
      date: { $gte: startOfDay, $lte: endOfDay },
      isActive: true,
    }).sort({ startTime: 1 });
  }

  /**
   * Increment slot capacity within a transaction
   */
  static async incrementSlotLoad(
    slotId: string,
    quantity: number,
    session: ClientSession
  ): Promise<IDeliverySlot | null> {
    const slot = await DeliverySlot.findById(slotId).session(session);

    if (!slot) {
      throw new Error("Delivery slot not found");
    }

    if (slot.currentLoad + quantity > slot.capacity) {
      throw new Error("Delivery slot capacity exceeded");
    }

    slot.currentLoad += quantity;
    return slot.save({ session });
  }

  /**
   * Seed some default slots for testing if none exist
   */
  static async seedSlots(date: Date): Promise<void> {
    const startOfDay = new Date(date);
    startOfDay.setHours(0, 0, 0, 0);

    const existing = await DeliverySlot.findOne({ date: { $gte: startOfDay, $lte: new Date(startOfDay.getTime() + 86400000) } });
    if (existing) return;

    const slots = [
      { startTime: "09:00", endTime: "12:00", capacity: 10 },
      { startTime: "12:00", endTime: "15:00", capacity: 10 },
      { startTime: "15:00", endTime: "18:00", capacity: 10 },
      { startTime: "18:00", endTime: "21:00", capacity: 10 },
    ];

    await DeliverySlot.insertMany(
      slots.map((s) => ({
        ...s,
        date: startOfDay,
        currentLoad: 0,
        isActive: true,
      }))
    );
  }
}
