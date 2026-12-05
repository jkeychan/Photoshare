/// <reference types="node" />
// Reads a password from stdin (hidden when typed at a terminal) and prints its
// PBKDF2 hash string for the PASSWORD_HASH secret. Usage:
//   node scripts/hash-password.ts | cf workers secrets update PASSWORD_HASH --worker photoshare --type secret_text
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { hashPassword } from "../src/auth.ts";

const silent = new Writable({ write: (_chunk, _enc, done) => done() });
if (process.stdin.isTTY) process.stderr.write("Password: ");
const rl = createInterface({ input: process.stdin, output: silent, terminal: process.stdin.isTTY });
const password = await new Promise<string>((resolve) => rl.once("line", resolve));
rl.close();
if (process.stdin.isTTY) process.stderr.write("\n");
if (!password) {
	process.stderr.write("Empty password.\n");
	process.exit(1);
}
process.stdout.write((await hashPassword(password)) + "\n");
