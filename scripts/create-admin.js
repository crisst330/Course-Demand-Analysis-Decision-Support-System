// Run once after configuring .env: node scripts/create-admin.js
// Generates a random demo password and stores ONLY its bcrypt hash in MariaDB.
import "dotenv/config";
import mysql from "mysql2/promise";
import bcrypt from "bcryptjs";
import process from 'process';
import { randomBytes } from "node:crypto";

const password = randomBytes(12).toString("base64url");
const hash = await bcrypt.hash(password, 12);
const db = await mysql.createConnection({
  host: process.env.DB_HOST || "127.0.0.1",
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME,
});
try {
  await db.execute(`CREATE TABLE IF NOT EXISTS APP_USER (
    Username VARCHAR(50) PRIMARY KEY,
    PasswordHash VARCHAR(255) NOT NULL
  ) ENGINE=InnoDB`);
  await db.execute(
    `INSERT INTO APP_USER (Username, PasswordHash) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE PasswordHash = VALUES(PasswordHash)`,
    ["admin", hash]
  );
  console.log("Database:", process.env.DB_NAME);
  console.log("Username: admin");
  console.log("Temporary password:", password);
  console.log("Save this password now; rerunning this script replaces it.");
} finally {
  await db.end();
}