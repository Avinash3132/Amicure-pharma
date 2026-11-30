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
   * Read a single slot, used to snapshot the delivery window onto an order.
   */
  static async getSlot(slotId: string): Promise<IDeliverySlot | null> {
    return DeliverySlot.findById(slotId);
  }

  /**
   * Atomically reserve slot capacity.
   *
   * `incrementSlotLoad` above reads then saves inside a caller-supplied session, which requires
   * a replica set. V2 orders must not depend on multi-document transactions being available, so
   * capacity is claimed with a single conditional update: the load only moves when the result
   * still fits, and `null` means the slot is full.
   */
  static async reserveSlotLoad(
    slotId: string,
    quantity = 1,
  ): Promise<IDeliverySlot | null> {
    return DeliverySlot.findOneAndUpdate(
      {
        _id: slotId,
        isActive: true,
        $expr: {
          $lte: [{ $add: ["$currentLoad", quantity] }, "$capacity"],
        },
      },
      { $inc: { currentLoad: quantity } },
      { new: true },
    );
  }

  /**
   * Release slot capacity. Guarded so a double release cannot drive the load below zero.
   */
  static async releaseSlotLoad(
    slotId: string,
    quantity = 1,
  ): Promise<IDeliverySlot | null> {
    return DeliverySlot.findOneAndUpdate(
      { _id: slotId, currentLoad: { $gte: quantity } },
      { $inc: { currentLoad: -quantity } },
      { new: true },
    );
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
