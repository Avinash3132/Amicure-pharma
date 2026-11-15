import mongoose from "mongoose";
import { Order, IOrder } from "./model";
import { DeliveryService } from "../delivery/service";
import { Medicine } from "../medicines/model";

export class OrderService {
  /**
   * Create a new order with a transaction
   */
  static async createOrder(orderData: any): Promise<IOrder> {
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
      const { userId, items, deliverySlotId, shippingAddress } = orderData;

      // 1. Calculate total amount and validate medicines
      let totalAmount = 0;
      for (const item of items) {
        const medicine = await Medicine.findById(item.medicineId).session(session);
        if (!medicine) {
          throw new Error(`Medicine not found: ${item.medicineId}`);
        }
        if (medicine.status !== "active") {
          throw new Error(`Medicine is not active: ${medicine.name}`);
        }
        
        // Use the medicine's selling price if not provided in the request
        const price = medicine.sellingPrice || 0;
        item.price = price;
        totalAmount += price * item.quantity;
      }

      // 2. Increment delivery slot load (this also validates capacity)
      await DeliveryService.incrementSlotLoad(deliverySlotId, 1, session);

      // 3. Create the order
      const order = new Order({
        userId,
        items,
        totalAmount,
        deliverySlotId,
        shippingAddress,
        status: "pending",
      });

      await order.save({ session });

      // 4. Commit transaction
      await session.commitTransaction();
      return order;
    } catch (error) {
      // Rollback transaction on error
      await session.abortTransaction();
      throw error;
    } finally {
      session.endSession();
    }
  }

  /**
   * Get order by ID
   */
  static async getOrderById(orderId: string): Promise<IOrder | null> {
    return Order.findById(orderId).populate("items.medicineId").populate("deliverySlotId");
  }

  /**
   * Get orders for a user
   */
  static async getUserOrders(userId: string): Promise<IOrder[]> {
    return Order.find({ userId }).sort({ createdAt: -1 });
  }
}
