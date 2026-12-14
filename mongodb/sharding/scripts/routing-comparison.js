const collection = db.getSiblingDB(process.env.MONGO_APP_DATABASE).getCollection(process.env.MONGO_DEMO_COLLECTION);
const cases = [
  { name: "targeted", filter: { productId: "900001", status: "published" }, expected: ["shard1"] },
  { name: "boundary", filter: { productId: "900501", status: "published" }, expected: ["shard2"] },
  { name: "scatter-gather", filter: { status: "published" }, expected: ["shard1", "shard2"] }
];
const sort = { createdAt: -1 };
const limit = 20;
for (const test of cases) {
  test.runs = [];
  const query = () => collection.find(test.filter).sort(sort).limit(limit);
  const rows = query().toArray();
  if (rows.length !== limit || rows.some((r, i) => r.status !== "published" ||
    (test.filter.productId && test.filter.productId !== r.productId) ||
    (i && rows[i - 1].createdAt < r.createdAt))) throw new Error(test.name + ": invalid result");
  test.clientRows = rows.length;
  for (let run = 1; run <= 5; run++) {
    const stats = query().explain("executionStats").executionStats;
    const stage = stats.executionStages;
    const shards = stage.shards.map(s => s.shardName).sort();
    if (JSON.stringify(shards) !== JSON.stringify(test.expected) ||
        stage.shards.some(s => !s.executionSuccess || s.nReturned < 1)) {
      throw new Error(test.name + ": unexpected routing " + JSON.stringify(shards));
    }
    const { nReturned, executionTimeMillis, totalKeysExamined, totalDocsExamined } = stats;
    test.runs.push({ run, stage: stage.stage, shards, nReturned, executionTimeMillis, totalKeysExamined, totalDocsExamined });
  }
}
print(JSON.stringify({ result: "PASS", sort, limit, cases }));
