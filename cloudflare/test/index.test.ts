import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { createSessionCookie } from "../src/auth.ts";

const ORIGIN = "https://example.com";
let cookie = "";

function fetchPage(path: string, init: RequestInit = {}): Promise<Response> {
	return SELF.fetch(`${ORIGIN}${path}`, { redirect: "manual", ...init });
}

function withCookie(path: string, headers: Record<string, string> = {}): Promise<Response> {
	return fetchPage(path, { headers: { Cookie: cookie, ...headers } });
}

function login(password: string, origin = ORIGIN): Promise<Response> {
	return fetchPage("/", {
		method: "POST",
		headers: { Origin: origin, "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({ password }).toString(),
	});
}

beforeAll(async () => {
	await env.MEDIA.put("media/2025/a.jpg", new Uint8Array(100));
	await env.MEDIA.put("media/2025/Spring Concert #2/x.jpg", "x");
	await env.MEDIA.put("thumbnails/2025/a.jpg", "thumb");
	await env.MEDIA.put("downloads/prog.pdf", "pdf");
	const res = await login("letmein");
	cookie = res.headers.get("Set-Cookie")!.split(";")[0]!;
});

describe("login", () => {
	it("shows the login form when logged out", async () => {
		const res = await fetchPage("/");
		expect(res.status).toBe(200);
		expect(await res.text()).toContain('name="password"');
	});

	it("rejects a wrong password", async () => {
		const res = await login("nope");
		expect(res.status).toBe(401);
		expect(res.headers.get("Set-Cookie")).toBeNull();
		expect(await res.text()).toContain("Login failed.");
	});

	it("rejects a cross-origin login", async () => {
		const res = await login("letmein", "https://evil.example");
		expect(res.status).toBe(403);
		expect(res.headers.get("Set-Cookie")).toBeNull();
	});

	it("sets a session cookie and redirects on the right password", async () => {
		const res = await login("letmein");
		expect(res.status).toBe(302);
		expect(res.headers.get("Location")).toBe("/");
		expect(res.headers.get("Set-Cookie")).toMatch(/^ps_session=/);
	});

	it("rate-limits login attempts per client IP, like nginx's 5 per minute", async () => {
		const attempt = (ip: string) =>
			fetchPage("/", {
				method: "POST",
				headers: {
					Origin: ORIGIN,
					"Content-Type": "application/x-www-form-urlencoded",
					"CF-Connecting-IP": ip,
				},
				body: new URLSearchParams({ password: "nope" }).toString(),
			});
		for (let i = 0; i < 5; i++) expect((await attempt("203.0.113.9")).status).toBe(401);
		const blocked = await attempt("203.0.113.9");
		expect(blocked.status).toBe(429);
		expect(await blocked.text()).toContain("Too many login attempts");
		expect((await attempt("198.51.100.7")).status).toBe(401);
	});

	it("logs out by expiring the cookie", async () => {
		const res = await withCookie("/logout");
		expect(res.status).toBe(302);
		expect(res.headers.get("Set-Cookie")).toContain("Max-Age=0");
	});
});

describe("auth gate", () => {
	it.each([
		"/static/media/2025/a.jpg",
		"/directory/2025/",
		"/thumb/2025/a.jpg",
		"/downloads/",
		"/download/prog.pdf/",
	])("redirects %s to login without a session and sends no bytes", async (path) => {
		const res = await fetchPage(path, { headers: { Range: "bytes=0-3" } });
		expect(res.status).toBe(302);
		expect(res.headers.get("Location")).toBe("/");
		expect(res.headers.get("Content-Range")).toBeNull();
		expect(await res.text()).toBe("");
	});

	it("rejects a cookie signed with a different key", async () => {
		const forged = (await createSessionCookie("other", Math.floor(Date.now() / 1000))).split(
			";",
		)[0]!;
		const res = await fetchPage("/directory/2025/", { headers: { Cookie: forged } });
		expect(res.status).toBe(302);
	});
});

describe("logged-in pages", () => {
	it("lists albums on /", async () => {
		const res = await withCookie("/");
		expect(res.status).toBe(200);
		expect(await res.text()).toContain('href="/directory/2025/"');
	});

	it("opens an album whose name needs encoding", async () => {
		const res = await withCookie("/directory/2025/Spring%20Concert%20%232/");
		expect(res.status).toBe(200);
		expect(await res.text()).toContain("x.jpg");
	});

	it("serves a page past the first", async () => {
		const res = await withCookie("/directory/2025/2/");
		expect(res.status).toBe(200);
		expect(await res.text()).toContain("<h1>2025</h1>");
	});

	it("streams media with Range support", async () => {
		const res = await withCookie("/static/media/2025/a.jpg", { Range: "bytes=0-3" });
		expect(res.status).toBe(206);
		expect(res.headers.get("Content-Range")).toBe("bytes 0-3/100");
		expect((await res.arrayBuffer()).byteLength).toBe(4);
	});

	it("serves a thumbnail as JPEG", async () => {
		const res = await withCookie("/thumb/2025/a.jpg");
		expect(res.status).toBe(200);
		expect(res.headers.get("Content-Type")).toBe("image/jpeg");
		expect(await res.text()).toBe("thumb");
	});

	it("serves downloads as attachments", async () => {
		expect(await (await withCookie("/downloads/")).text()).toContain("/download/prog.pdf/");
		const res = await withCookie("/download/prog.pdf/");
		expect(res.headers.get("Content-Disposition")).toContain("prog.pdf");
		expect(await res.text()).toBe("pdf");
	});

	it.each([
		"/directory/nope/",
		"/static/media/2025/missing.jpg",
		"/thumb/2025/missing.jpg",
		"/nope",
	])("returns 404 for %s", async (path) => {
		const res = await withCookie(path);
		expect(res.status).toBe(404);
		expect(await res.text()).toContain("Page not found.");
	});

	it.each(["/directory/a/..%2f../", "/static/media/..%2f..%2fsecret", "/directory/%E0%A4%A/"])(
		"returns 400 for unsafe path %s",
		async (path) => {
			const res = await withCookie(path);
			expect(res.status).toBe(400);
			expect(await res.text()).toContain("Bad request.");
		},
	);
});

describe("security headers", () => {
	it.each(["/", "/directory/2025/", "/static/media/2025/a.jpg", "/nope"])(
		"are set on %s",
		async (path) => {
			const res = await withCookie(path);
			expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
			expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'self'");
			expect(res.headers.get("Strict-Transport-Security")).toContain("max-age=63072000");
			expect(res.headers.get("X-Robots-Tag")).toBe("noindex");
			await res.body?.cancel();
		},
	);
});
