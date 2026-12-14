function requireEnvironmentVariable(name) {
  const value = process.env[name];

  if (!value) {
    throw new Error(`${name} is required`);
  }

  return value;
}

const shard1ReplicaSet = requireEnvironmentVariable("MONGO_SHARD1_REPLICA_SET");
const shard2ReplicaSet = requireEnvironmentVariable("MONGO_SHARD2_REPLICA_SET");
const applicationDatabaseName = requireEnvironmentVariable("MONGO_APP_DATABASE");
const applicationUsername = requireEnvironmentVariable("MONGO_APP_USERNAME");
const applicationPassword = requireEnvironmentVariable("MONGO_APP_PASSWORD");
const analystUsername = requireEnvironmentVariable("MONGO_ANALYST_USERNAME");
const analystPassword = requireEnvironmentVariable("MONGO_ANALYST_PASSWORD");
const collectionName = requireEnvironmentVariable("MONGO_DEMO_COLLECTION");
const adminDatabase = db.getSiblingDB("admin");

function addShardIfMissing(shardName, connectionString) {
  const shards = adminDatabase.runCommand({ listShards: 1 }).shards;

  if (!shards.some((shard) => shard._id === shardName)) {
    printjson(adminDatabase.runCommand({
      addShard: connectionString,
      name: shardName
    }));
  }
}

addShardIfMissing("shard1", `${shard1ReplicaSet}/${process.env.SHARD1_HOST || "shard1:27017"}`);
addShardIfMissing("shard2", `${shard2ReplicaSet}/${process.env.SHARD2_HOST || "shard2:27017"}`);

const applicationDatabase = db.getSiblingDB(applicationDatabaseName);

if (applicationDatabase.getUser(applicationUsername)) {
  applicationDatabase.updateUser(applicationUsername, {
    pwd: applicationPassword,
    roles: [{ role: "readWrite", db: applicationDatabaseName }]
  });
} else {
  applicationDatabase.createUser({
    user: applicationUsername,
    pwd: applicationPassword,
    roles: [{ role: "readWrite", db: applicationDatabaseName }]
  });
}

if (applicationDatabase.getUser(analystUsername)) {
  applicationDatabase.updateUser(analystUsername, {
    pwd: analystPassword,
    roles: [{ role: "read", db: applicationDatabaseName }]
  });
} else {
  applicationDatabase.createUser({
    user: analystUsername,
    pwd: analystPassword,
    roles: [{ role: "read", db: applicationDatabaseName }]
  });
}

const validator = {
  $jsonSchema: {
    bsonType: "object",
    required: ["productId", "customerId", "rating", "text", "status", "schemaVersion", "createdAt", "updatedAt"],
    additionalProperties: false,
    properties: {
      _id: { bsonType: "objectId" },
      productId: { bsonType: "string", pattern: "^[1-9][0-9]*$" },
      customerId: { bsonType: "string", pattern: "^[1-9][0-9]*$" },
      rating: { bsonType: "int", minimum: 1, maximum: 5 },
      text: { bsonType: "string", minLength: 3, maxLength: 3000 },
      status: { bsonType: "string", enum: ["pending", "published", "rejected"] },
      schemaVersion: { bsonType: "int", enum: [1] },
      createdAt: { bsonType: "date" },
      updatedAt: { bsonType: "date" }
    }
  }
};

const namespace = applicationDatabaseName + "." + collectionName;
const configDb = db.getSiblingDB("config");
const key = { productId: 1 };
const middle = { productId: "900501" };
const options = { validator, validationLevel: "strict", validationAction: "error" };
const previous = configDb.collections.findOne({ _id: namespace });
if (previous && !previous.unsplittable && JSON.stringify(previous.key) !== JSON.stringify(key)) {
  throw new Error("Unexpected shard key for " + namespace);
}
if (!configDb.databases.findOne({ _id: applicationDatabaseName })) {
  adminDatabase.runCommand({ enableSharding: applicationDatabaseName, primaryShard: "shard1" });
}
if (applicationDatabase.getCollectionNames().includes(collectionName)) {
  applicationDatabase.runCommand({ collMod: collectionName, ...options });
} else {
  applicationDatabase.createCollection(collectionName, options);
}
const reviews = applicationDatabase.getCollection(collectionName);
reviews.createIndex(key, { name: "reviews_shard_key" });
reviews.createIndex({ productId: 1, customerId: 1 }, { name: "uniq_review_per_customer_product", unique: true });
reviews.createIndex({ productId: 1, status: 1, createdAt: -1 }, { name: "reviews_by_product_status_date" });
reviews.createIndex({ status: 1, createdAt: -1 }, { name: "reviews_by_status_date" });

if (!previous || previous.unsplittable) {
  adminDatabase.runCommand({ shardCollection: namespace, key });
}
const metadata = configDb.collections.findOne({ _id: namespace });
if (!metadata || metadata.unsplittable || JSON.stringify(metadata.key) !== JSON.stringify(key)) {
  throw new Error("Collection is not sharded by productId");
}
const uuid = metadata.uuid;
if (!configDb.chunks.findOne({ uuid, min: middle })) {
  adminDatabase.runCommand({ split: namespace, middle });
}
const chunks = configDb.chunks.find({ uuid }).sort({ min: 1 }).toArray();
if (chunks.length !== 2 || chunks[1].min.productId !== middle.productId) {
  throw new Error("Expected two ranges separated at 900501");
}
for (const [index, productId] of ["900001", "900501"].entries()) {
  const to = "shard" + (index + 1);
  if (chunks[index].shard !== to) {
    adminDatabase.runCommand({ moveChunk: namespace, find: { productId }, to, _waitForDelete: true });
  }
}
print("Initialized " + namespace + " on shard1 and shard2");
