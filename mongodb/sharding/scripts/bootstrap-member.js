const replicaSetName = process.env.BOOTSTRAP_REPLICA_SET;
const memberHosts = (process.env.BOOTSTRAP_MEMBERS || "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);
const isConfigServer = process.env.BOOTSTRAP_CONFIG_SERVER === "true";

if (!replicaSetName || memberHosts.length === 0) {
  throw new Error("BOOTSTRAP_REPLICA_SET and BOOTSTRAP_MEMBERS are required");
}

const configuration = {
  _id: replicaSetName,
  members: memberHosts.map((host, index) => ({
    _id: index,
    host,
    priority: index === 0 ? 2 : 1
  }))
};

if (isConfigServer) {
  configuration.configsvr = true;
}

printjson(rs.initiate(configuration));
