const rootUsername = process.env.MONGO_ROOT_USERNAME;
const rootPassword = process.env.MONGO_ROOT_PASSWORD;

if (!rootUsername || !rootPassword) {
  throw new Error("MONGO_ROOT_USERNAME and MONGO_ROOT_PASSWORD are required");
}

db.getSiblingDB("admin").createUser({
  user: rootUsername,
  pwd: rootPassword,
  roles: [{ role: "root", db: "admin" }]
});

print(`Created root user: ${rootUsername}`);
