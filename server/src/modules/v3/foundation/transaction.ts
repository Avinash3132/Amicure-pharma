import mongoose, { type ClientSession } from "mongoose";
// This repository's MongoDB driver returns the commit receipt from withTransaction.
export async function clinicalTransaction<T>(
  command: (session: ClientSession) => Promise<T>,
): Promise<T> {
  let result: T;
  await mongoose.connection.transaction(async (session) => {
    result = await command(session);
  });
  return result!;
}
