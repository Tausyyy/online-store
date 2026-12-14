const adminDatabase = db.getSiblingDB("admin");
const configDatabase = db.getSiblingDB("config");

printjson({
  hello: adminDatabase.runCommand({ hello: 1 }),
  shards: adminDatabase.runCommand({ listShards: 1 }).shards,
  databases: configDatabase.databases.find().toArray(),
  collections: configDatabase.collections.find({ dropped: { $ne: true } }).toArray()
});
