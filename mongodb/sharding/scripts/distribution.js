function requireEnvironmentVariable(name) {
  const value = process.env[name];

  if (!value) {
    throw new Error(`${name} is required`);
  }

  return value;
}

const databaseName = requireEnvironmentVariable("MONGO_APP_DATABASE");
const collectionName = requireEnvironmentVariable("MONGO_DEMO_COLLECTION");
const collection = db.getSiblingDB(databaseName)[collectionName];
const distribution = collection.aggregate([
  { $collStats: { storageStats: {} } },
  {
    $project: {
      _id: 0,
      shard: 1,
      documentCount: "$storageStats.count",
      storageBytes: "$storageStats.storageSize",
      totalIndexBytes: "$storageStats.totalIndexSize"
    }
  },
  { $sort: { shard: 1 } }
]).toArray();

const namespace = databaseName + "." + collectionName;
const configDb = db.getSiblingDB("config");
const meta = configDb.collections.findOne({ _id: namespace });
const ranges = configDb.chunks.find({ uuid: meta.uuid }).sort({ min: 1 }).toArray();
const total = collection.countDocuments({});
const published = collection.countDocuments({ status: "published" });
const sets = db.adminCommand({ connPoolStats: 1 }).replicaSets;
if (db.hello().msg !== "isdbgrid" || JSON.stringify(meta.key) !== '{"productId":1}' ||
    ranges.length !== 2 || ranges[1].min.productId !== "900501" ||
    total !== 50000 || published !== 40000 || distribution.length !== 2) {
  throw new Error("Unexpected topology or dataset");
}
distribution.forEach((row, i) => {
  if (row.shard !== "shard" + (i + 1) || ranges[i].shard !== row.shard || Number(row.documentCount) !== 25000) {
    throw new Error("Unexpected distribution on " + row.shard);
  }
  row.share = Number(row.documentCount) / total;
});
print(EJSON.stringify({ date: new Date().toISOString(), version: db.version(), namespace, key: meta.key,
  sets, router: db.hello().msg, total, published, distribution }, { relaxed: true }));
