const replicaSetName = process.env.MONGO_CONFIG_REPLICA_SET;

if (!replicaSetName) {
  throw new Error("MONGO_CONFIG_REPLICA_SET is required");
}

let initialized = true;

try {
  rs.status();
} catch (error) {
  if (error.code === 94 || error.codeName === "NotYetInitialized") {
    initialized = false;
  } else {
    throw error;
  }
}

if (!initialized) {
  printjson(rs.initiate({
    _id: replicaSetName,
    configsvr: true,
    members: [
      { _id: 0, host: "config1:27017", priority: 2 },
      { _id: 1, host: "config2:27017", priority: 1 },
      { _id: 2, host: "config3:27017", priority: 1 }
    ]
  }));
} else {
  print("Config server replica set is already initialized.");
}
