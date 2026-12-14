require("dotenv").config();

const crypto = require("node:crypto");
const { createSupabaseDatabase } = require("../src/db");
const { bcrypt, createToken, hashToken } = require("../src/auth");

const [email, password] = process.argv.slice(2);
if (!email || !password) {
  console.error("Usage: npm run seed -- <patient-email> <temporary-password>");
  process.exit(1);
}
if (password.length < 10) {
  console.error("The temporary password must be at least 10 characters.");
  process.exit(1);
}

async function seed() {
  const db = createSupabaseDatabase();
  try {
    let gp = await db.findGp();
    let gpPassword;
    if (!gp) {
      gpPassword = crypto.randomBytes(24).toString("base64url");
      gp = { id: crypto.randomUUID(), email: "demo.gp@carepath.local" };
      await db.createGp({
        id: gp.id,
        email: gp.email,
        passwordHash: bcrypt.hashSync(gpPassword, 12),
        createdAt: new Date().toISOString()
      });
    }

    const appointmentId = crypto.randomUUID();
    const token = createToken();
    const expiresAt = new Date(Date.now() + Number(process.env.INVITE_EXPIRES_HOURS || 72) * 3600000).toISOString();
    await db.createInvite({
      appointmentId,
      gpId: gp.id,
      scheduledAt: new Date(Date.now() + 86400000).toISOString(),
      createdAt: new Date().toISOString(),
      inviteId: crypto.randomUUID(),
      tokenHash: hashToken(token),
      email,
      expiresAt
    });

    console.log(JSON.stringify({ appointmentId, inviteToken: token, gpEmail: gp.email, ...(gpPassword ? { gpPassword } : {}) }, null, 2));
  } finally {
    await db.close();
  }
}

seed().catch((error) => {
  console.error("Could not seed Supabase:", error);
  process.exitCode = 1;
});
