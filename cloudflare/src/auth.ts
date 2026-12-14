export const SESSION_COOKIE = "ps_session";
export const SESSION_TTL_SECONDS = 86400;
const COOKIE_ATTRIBUTES = "Path=/; HttpOnly; Secure; SameSite=Lax";

const SCHEME = "pbkdf2_sha256";
const DEFAULT_ITERATIONS = 100000;
const encoder = new TextEncoder();

function toBase64(bytes: Uint8Array): string {
	return btoa(String.fromCharCode(...bytes));
}

function fromBase64(s: string): Uint8Array {
	return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

function toBase64Url(bytes: Uint8Array): string {
	return toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(s: string): Uint8Array {
	return fromBase64(s.replace(/-/g, "+").replace(/_/g, "/"));
}

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
	const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, [
		"deriveBits",
	]);
	const bits = await crypto.subtle.deriveBits(
		{ name: "PBKDF2", hash: "SHA-256", salt, iterations },
		key,
		256,
	);
	return new Uint8Array(bits);
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
	return diff === 0;
}

export async function hashPassword(
	password: string,
	iterations: number = DEFAULT_ITERATIONS,
	salt: Uint8Array = crypto.getRandomValues(new Uint8Array(16)),
): Promise<string> {
	const hash = await pbkdf2(password, salt, iterations);
	return `${SCHEME}$${iterations}$${toBase64(salt)}$${toBase64(hash)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
	const parts = stored.split("$");
	if (parts.length !== 4 || parts[0] !== SCHEME || !/^[1-9]\d*$/.test(parts[1]!)) return false;
	try {
		const expected = fromBase64(parts[3]!);
		const actual = await pbkdf2(password, fromBase64(parts[2]!), Number(parts[1]));
		return constantTimeEqual(actual, expected);
	} catch {
		return false;
	}
}

// The session secret is fixed for an isolate's lifetime, so import it once rather than per request.
let cachedHmacKey: { key: string; cryptoKey: Promise<CryptoKey> } | undefined;

function hmacKey(key: string): Promise<CryptoKey> {
	if (cachedHmacKey?.key !== key) {
		cachedHmacKey = {
			key,
			cryptoKey: crypto.subtle.importKey(
				"raw",
				encoder.encode(key),
				{ name: "HMAC", hash: "SHA-256" },
				false,
				["sign", "verify"],
			),
		};
	}
	return cachedHmacKey.cryptoKey;
}

export async function createSessionCookie(key: string, nowSeconds: number): Promise<string> {
	const exp = String(nowSeconds + SESSION_TTL_SECONDS);
	const sig = await crypto.subtle.sign("HMAC", await hmacKey(key), encoder.encode(exp));
	const value = `${exp}.${toBase64Url(new Uint8Array(sig))}`;
	return `${SESSION_COOKIE}=${value}; ${COOKIE_ATTRIBUTES}; Max-Age=${SESSION_TTL_SECONDS}`;
}

export const clearSessionCookie = `${SESSION_COOKIE}=; ${COOKIE_ATTRIBUTES}; Max-Age=0`;

export async function isValidSession(
	cookieHeader: string | null,
	key: string,
	nowSeconds: number,
): Promise<boolean> {
	const value = cookieHeader
		?.split(";")
		.map((c) => c.trim())
		.find((c) => c.startsWith(`${SESSION_COOKIE}=`))
		?.slice(SESSION_COOKIE.length + 1);
	const match = value?.match(/^(\d+)\.([A-Za-z0-9_-]+)$/);
	if (!match || Number(match[1]) <= nowSeconds) return false;
	try {
		return await crypto.subtle.verify(
			"HMAC",
			await hmacKey(key),
			fromBase64Url(match[2]!),
			encoder.encode(match[1]!),
		);
	} catch {
		return false;
	}
}
