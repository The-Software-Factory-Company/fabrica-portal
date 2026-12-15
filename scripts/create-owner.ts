// Reads the password from stdin and creates or updates the owner's account.
// Called by scripts/create-owner.sh, which asks for the password without echo.
import { text } from "node:stream/consumers";
import { upsertUser } from "../lib/auth/accounts.ts";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "../lib/auth/password.ts";
import { createDb } from "../lib/db/client.ts";

const email = process.argv[2] ?? "";
const password = await text(process.stdin);

if (!/^[^\s@]+@[^\s@]+$/.test(email)) {
  console.error("El correo no es válido.");
  process.exit(1);
}
if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
  console.error(`La contraseña debe tener entre ${MIN_PASSWORD_LENGTH} y ${MAX_PASSWORD_LENGTH} caracteres.`);
  process.exit(1);
}

const db = createDb();
try {
  const user = await upsertUser(db, email, password);
  console.log(`Cuenta lista: ${user.email}`);
} finally {
  await db.destroy();
}
