const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
const { execFileSync } = require("node:child_process");
process.chdir(__dirname);
const password = () => randomBytes(24).toString("hex");
fs.mkdirSync("secrets", { recursive: true, mode: 0o700 });
if (!fs.existsSync(".env")) {
  const values = {
    MONGO_ROOT_USERNAME: "labadmin",
    MONGO_ROOT_PASSWORD: password(),
    MONGO_APP_USERNAME: "store_app",
    MONGO_APP_PASSWORD: password(),
    MONGO_ANALYST_USERNAME: "store_reader",
    MONGO_ANALYST_PASSWORD: password(),
    MONGO_APP_DATABASE: "online_store_lab6",
    MONGO_DEMO_COLLECTION: "product_reviews",
    MONGO_SEED_DOCUMENTS: 50000,
    MONGOS_PORT: 27020
  };
  fs.writeFileSync(".env", Object.entries(values).map(([k,v]) => k + "=" + v).join("\n") + "\n", { mode: 0o600, flag: "wx" });
}
if (!fs.existsSync("secrets/mongo-keyfile")) {
  fs.writeFileSync("secrets/mongo-keyfile", randomBytes(756).toString("base64"), { mode: 0o400, flag: "wx" });
}
const compose = (...args) => execFileSync("docker", ["compose", "--profile", "tools", ...args],
  { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
compose("config", "--quiet");
compose("up", "-d", "client");
const read = (user, script) => JSON.parse(compose("exec", "-T", "client", "sh",
  "/scripts/" + user + "-client.sh", "--file", "/scripts/" + script + ".js"));
const seed = read("app", "seed-data");
const distribution = read("root", "distribution");
const routing = read("app", "routing-comparison");
if (routing.result !== "PASS") throw new Error("Routing failed");
fs.mkdirSync("local-results", { recursive: true });
for (const [name, data] of Object.entries({ seed, distribution, routing })) {
  fs.writeFileSync("local-results/" + name + ".json", JSON.stringify(data, null, 2) + "\n");
}
console.table(distribution.distribution);
for (const test of routing.cases) console.log("[PASS]", test.name, test.runs[0].shards, test.runs.length);
