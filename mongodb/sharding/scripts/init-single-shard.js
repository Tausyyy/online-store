const replicaSetName = process.env.SHARD_REPLICA_SET;
const memberHost = process.env.SHARD_HOST;

if (!replicaSetName || !memberHost) {
  throw new Error("SHARD_REPLICA_SET and SHARD_HOST are required");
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
    members: [{ _id: 0, host: memberHost, priority: 1 }]
  }));
} else {
  print(`${replicaSetName} is already initialized.`);
}
