import { describe, expect, it } from "vite-plus/test";
import {
	createSessionCookie,
	hashPassword,
	isValidSession,
	SESSION_COOKIE,
	verifyPassword,
} from "../src/auth.ts";

const SALT = new TextEncoder().encode("salt");
// PBKDF2-HMAC-SHA256("password", "salt", 2 iterations, 32 bytes), computed with Python hashlib.
const KNOWN_HASH = "pbkdf2_sha256$2$c2FsdA==$rk0Mla9rRtMtCt/5KPBt0CowP47zwlHf1uLYWpVHTEM=";

function cookieValue(setCookie: string): string {
	return setCookie.split(";")[0]!.slice(`${SESSION_COOKIE}=`.length);
}

describe("hashPassword", () => {
	it("produces the standard PBKDF2-SHA256 output in the stored format", async () => {
		expect(await hashPassword("password", 2, SALT)).toBe(KNOWN_HASH);
	});

	it("defaults to 100000 iterations with a random 16-byte salt", async () => {
		const [scheme, iterations, salt] = (await hashPassword("pw")).split("$");
		expect(scheme).toBe("pbkdf2_sha256");
		expect(iterations).toBe("100000");
		expect(atob(salt!).length).toBe(16);
		expect(await hashPassword("pw")).not.toBe(await hashPassword("pw"));
	});
});

describe("verifyPassword", () => {
	it("accepts the right password against a known hash", async () => {
		expect(await verifyPassword("password", KNOWN_HASH)).toBe(true);
	});

	it("rejects a wrong or differently-cased password", async () => {
		expect(await verifyPassword("Password", KNOWN_HASH)).toBe(false);
		expect(await verifyPassword("", KNOWN_HASH)).toBe(false);
	});

	it("round-trips with hashPassword", async () => {
		const h = await hashPassword("pw", 1000, SALT);
		expect(await verifyPassword("pw", h)).toBe(true);
		expect(await verifyPassword("PW", h)).toBe(false);
	});

	it("returns false instead of throwing on malformed stored values", async () => {
		for (const bad of [
			"garbage",
			"",
			"$2b$12$qfPpsxfAlFNAmznoj/n3wuitqnOkhYydBFSs7uMBaMrdO5gUGG2UK",
			"pbkdf2_sha256$abc$c2FsdA==$rk0M",
			"pbkdf2_sha256$0$c2FsdA==$rk0M",
			"pbkdf2_sha256$2$!!!$rk0M",
		]) {
			expect(await verifyPassword("password", bad)).toBe(false);
		}
	});
});

describe("session cookie", () => {
	it("sets the required cookie attributes", async () => {
		const c = await createSessionCookie("k", 1000);
		expect(c.startsWith(`${SESSION_COOKIE}=`)).toBe(true);
		for (const attr of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/", "Max-Age=86400"]) {
			expect(c).toContain(attr);
		}
	});

	it("signs exp = now + 86400 with HMAC-SHA256", async () => {
		// HMAC-SHA256(key "k", "87400"), base64url, computed with Python hmac.
		expect(cookieValue(await createSessionCookie("k", 1000))).toBe(
			"87400.6LhZu90WezF-u7uBsPcA-dw5MCcqZywOkCyFzVNsqoI",
		);
	});

	it("is valid until it expires", async () => {
		const v = cookieValue(await createSessionCookie("k", 1000));
		expect(await isValidSession(`${SESSION_COOKIE}=${v}`, "k", 1000 + 86399)).toBe(true);
		expect(await isValidSession(`${SESSION_COOKIE}=${v}`, "k", 1000 + 86401)).toBe(false);
	});

	it("rejects a different key, a tampered signature, a tampered expiry, and no cookie", async () => {
		const v = cookieValue(await createSessionCookie("k", 1000));
		const flipped = v.slice(0, -1) + (v.endsWith("A") ? "B" : "A");
		const extended = v.replace(/^\d+/, "999999999");
		expect(await isValidSession(`${SESSION_COOKIE}=${v}`, "other", 1000)).toBe(false);
		expect(await isValidSession(`${SESSION_COOKIE}=${flipped}`, "k", 1000)).toBe(false);
		expect(await isValidSession(`${SESSION_COOKIE}=${extended}`, "k", 1000)).toBe(false);
		expect(await isValidSession(`${SESSION_COOKIE}=garbage`, "k", 1000)).toBe(false);
		expect(await isValidSession(null, "k", 1000)).toBe(false);
	});

	it("finds the session among other cookies", async () => {
		const v = cookieValue(await createSessionCookie("k", 1000));
		expect(await isValidSession(`a=1; ${SESSION_COOKIE}=${v}; b=2`, "k", 1000)).toBe(true);
	});
});
