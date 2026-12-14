require("dotenv").config();

const { makeApp } = require("./app");
const { createSupabaseDatabase } = require("./db");

const port = Number(process.env.PORT || 3000);
const db = createSupabaseDatabase();

async function start() {
  await db.checkConnection();
  const app = makeApp(db);
  const server = app.listen(port, () => console.log(`Backend listening on port ${port}`));
  server.on("close", () => db.close());
}

start().catch((error) => {
  console.error("Could not start backend:", error);
  process.exitCode = 1;
});
