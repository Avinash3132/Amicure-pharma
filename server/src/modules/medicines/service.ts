import { Medicine, IMedicine } from "./model";
import { logger } from "../../utils/logger";

export class MedicineService {
  /**
   * Search medicines with text index and cursor-based pagination
   */
  static async search(params: {
    query?: string;
    cursor?: string;
    limit?: number;
    rxRequired?: boolean;
    status?: string;
  }): Promise<{
    items: IMedicine[];
    nextCursor: string | null;
    hasMore: boolean;
    total: number;
  }> {
    const { query, cursor, limit = 20, rxRequired, status = "active" } = params;
    
    const filter: any = { status };
    
    if (query) {
      filter.$text = { $search: query };
    }
    if (rxRequired !== undefined) {
      filter.rxRequired = rxRequired;
    }

    if (cursor) {
      filter._id = { $gt: cursor };
    }

    // If query exists, we might want to sort by text score
    const sort: any = query 
      ? { score: { $meta: "textScore" }, _id: 1 } 
      : { _id: 1 };

    const projection = query 
      ? { score: { $meta: "textScore" } } 
      : {};

    const results = await Medicine.find(filter, projection)
      .sort(sort)
      .limit(limit + 1)
      .lean();

    const items = results.slice(0, limit) as IMedicine[];
    const hasMore = results.length > limit;
    const countFilter = { ...filter };
    delete countFilter._id;
    const total = await Medicine.countDocuments(countFilter);
    
    const lastItem = items[items.length - 1];
    const nextCursor = hasMore && lastItem ? lastItem._id.toString() : null;

    return {
      items,
      nextCursor,
      hasMore,
      total,
    };
  }

  /**
   * Get medicine by ID
   */
  static async getById(id: string): Promise<IMedicine | null> {
    return Medicine.findById(id).lean();
  }

  /**
   * Create a single medicine
   */
  static async create(data: Partial<IMedicine>): Promise<IMedicine> {
    const medicine = new Medicine(data);
    await medicine.save();
    logger.info(`Medicine created: ${medicine.name} (${medicine._id})`);
    return medicine;
  }

  /**
   * Bulk import medicines
   */
  static async import(items: Partial<IMedicine>[]): Promise<{
    successCount: number;
    errors: string[];
  }> {
    const errors: string[] = [];
    let successCount = 0;

    // Use bulkWrite for efficiency
    const operations = items.map(item => ({
      updateOne: {
        filter: { name: item.name, manufacturer: item.manufacturer }, // Simple duplicate check
        update: { $set: item },
        upsert: true,
      }
    }));

    try {
      const result = await Medicine.bulkWrite(operations);
      successCount = result.upsertedCount + result.modifiedCount;
      logger.info(`Bulk import completed: ${successCount} items processed`);
    } catch (error: any) {
      logger.error("Bulk import failed", error);
      errors.push(error.message);
    }

    return { successCount, errors };
  }
}
