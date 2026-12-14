const count = Number(process.env.MONGO_SEED_DOCUMENTS);
if (count !== 50000) throw new Error("The lab dataset requires 50000 reviews");
const reviews = db.getSiblingDB(process.env.MONGO_APP_DATABASE).getCollection(process.env.MONGO_DEMO_COLLECTION);
const batchSize = 1000;
let inserted = 0;
for (let start = 0; start < count; start += batchSize) {
  const operations = [];
  for (let i = start; i < start + batchSize; i++) {
    const productId = String(900001 + i % 1000);
    const customerId = String(910001 + i);
    const cycle = Math.floor(i / 1000) % 10;
    const status = cycle === 8 ? "pending" : cycle === 9 ? "rejected" : "published";
    const date = new Date(Date.UTC(2025, 0, 1) + i * 60000);
    const review = {
      productId, customerId, rating: Int32(i % 5 + 1), text: "Отзыв покупателя номер " + i,
      status, schemaVersion: Int32(1), createdAt: date, updatedAt: date
    };
    operations.push({
      updateOne: {
        filter: { productId, customerId },
        update: { $setOnInsert: review },
        upsert: true
      }
    });
  }
  inserted += reviews.bulkWrite(operations, { ordered: false }).upsertedCount;
}
const total = reviews.countDocuments({});
if (total !== count) throw new Error("Unexpected document count: " + total);
print(JSON.stringify({ inserted, total }));
