import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const db = new PrismaClient();

async function main() {
  const username = process.env.BOOTSTRAP_ADMIN_USERNAME?.trim();
  const name = process.env.BOOTSTRAP_ADMIN_NAME?.trim() || "Prestige Administrator";
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD || "";
  if (!username || password.length < 12) {
    throw new Error("Set BOOTSTRAP_ADMIN_USERNAME and a BOOTSTRAP_ADMIN_PASSWORD of at least 12 characters in .env before seeding.");
  }
  const passwordHash = await bcrypt.hash(password, 12);
  await db.user.upsert({
    where: { username },
    update: {},
    create: { username, name, passwordHash, role: "ADMIN", active: true, mustChangePassword: false },
  });
  console.log(`Admin account ready: ${username}`);
  console.log("No demo competitions or participants were seeded.");
}

main().catch((error) => { console.error(error); process.exit(1); }).finally(async () => db.$disconnect());
