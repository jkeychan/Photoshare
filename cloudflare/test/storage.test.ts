import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { listChildren, objectResponse } from "../src/storage.ts";

const BYTES = Uint8Array.from({ length: 100 }, (_, i) => i);

beforeAll(async () => {
	await env.MEDIA.put("media/2024/a.jpg", "x");
	await env.MEDIA.put("media/2025/x/b.jpg", "x");
	await env.MEDIA.put("media/2025/top.mp4", "x");
	await env.MEDIA.put("media/2025/", "");
	await env.MEDIA.put("bytes/clip.mp4", BYTES, { httpMetadata: { contentType: "video/mp4" } });
	await Promise.all(
		Array.from({ length: 1005 }, (_, i) =>
			env.MEDIA.put(`media/big/f${String(i).padStart(4, "0")}.jpg`, "x"),
		),
	);
});

function get(headers: Record<string, string> = {}, method = "GET"): Request {
	return new Request("https://example.com/static/media/clip.mp4", { method, headers });
}

describe("listChildren", () => {
	it("returns sorted sub-directories and files at one level", async () => {
		expect(await listChildren(env.MEDIA, "media/")).toEqual({
			files: [],
			dirs: ["2024", "2025", "big"],
		});
		expect(await listChildren(env.MEDIA, "media/2025/")).toEqual({
			files: ["top.mp4"],
			dirs: ["x"],
		});
	});

	it("follows the cursor past one list page", async () => {
		const { files } = await listChildren(env.MEDIA, "media/big/");
		expect(files.length).toBe(1005);
		expect(files[0]).toBe("f0000.jpg");
		expect(files.at(-1)).toBe("f1004.jpg");
	});

	it("returns empty lists for a missing prefix", async () => {
		expect(await listChildren(env.MEDIA, "media/nope/")).toEqual({ files: [], dirs: [] });
	});
});

describe("objectResponse", () => {
	it("returns null for a missing key", async () => {
		expect(await objectResponse(env.MEDIA, "bytes/missing.mp4", get(), {})).toBeNull();
	});

	it("streams the whole object with 200 and Accept-Ranges", async () => {
		const res = (await objectResponse(env.MEDIA, "bytes/clip.mp4", get(), {}))!;
		expect(res.status).toBe(200);
		expect(res.headers.get("Accept-Ranges")).toBe("bytes");
		expect(res.headers.get("Content-Length")).toBe("100");
		expect(res.headers.get("Content-Type")).toBe("video/mp4");
		expect(res.headers.get("Cache-Control")).toBe("private, max-age=7776000, immutable");
		expect(res.headers.get("ETag")).toBeTruthy();
		expect(new Uint8Array(await res.arrayBuffer())).toEqual(BYTES);
	});

	it.each([
		["bytes=10-19", "bytes 10-19/100", 10, 10],
		["bytes=90-", "bytes 90-99/100", 10, 90],
		["bytes=-5", "bytes 95-99/100", 5, 95],
	])("serves Range %s as 206 %s", async (range, contentRange, length, first) => {
		const res = (await objectResponse(env.MEDIA, "bytes/clip.mp4", get({ Range: range }), {}))!;
		expect(res.status).toBe(206);
		expect(res.headers.get("Content-Range")).toBe(contentRange);
		expect(res.headers.get("Content-Length")).toBe(String(length));
		const body = new Uint8Array(await res.arrayBuffer());
		expect(body.length).toBe(length);
		expect(body[0]).toBe(first);
	});

	it.each(["bytes=0-", "bytes=0-99", "bytes=0-500"])(
		"answers a whole-file Range %s with 206, as Safari requires",
		async (range) => {
			const res = (await objectResponse(env.MEDIA, "bytes/clip.mp4", get({ Range: range }), {}))!;
			expect(res.status).toBe(206);
			expect(res.headers.get("Content-Range")).toBe("bytes 0-99/100");
			expect(res.headers.get("Content-Length")).toBe("100");
			expect((await res.arrayBuffer()).byteLength).toBe(100);
		},
	);

	it.each(["bytes=abc", "bytes=500-600"])(
		"ignores an unusable Range %s and serves the whole object",
		async (range) => {
			const res = (await objectResponse(env.MEDIA, "bytes/clip.mp4", get({ Range: range }), {}))!;
			expect(res.status).toBe(200);
			expect((await res.arrayBuffer()).byteLength).toBe(100);
		},
	);

	it("lets the caller override the content type", async () => {
		const res = (await objectResponse(env.MEDIA, "media/2025/top.mp4", get(), {
			contentType: "video/quicktime",
		}))!;
		expect(res.headers.get("Content-Type")).toBe("video/quicktime");
		await res.body?.cancel();
	});

	it("falls back to application/octet-stream", async () => {
		const res = (await objectResponse(env.MEDIA, "media/2025/top.mp4", get(), {}))!;
		expect(res.headers.get("Content-Type")).toBe("application/octet-stream");
		await res.body?.cancel();
	});

	it("sets an RFC 5987 attachment filename", async () => {
		const res = (await objectResponse(env.MEDIA, "bytes/clip.mp4", get(), {
			attachmentName: "a b.jpg",
		}))!;
		expect(res.headers.get("Content-Disposition")).toBe("attachment; filename*=UTF-8''a%20b.jpg");
		await res.body?.cancel();
	});

	it("answers HEAD with headers and no body", async () => {
		const res = (await objectResponse(env.MEDIA, "bytes/clip.mp4", get({}, "HEAD"), {}))!;
		expect(res.status).toBe(200);
		expect(res.headers.get("Content-Length")).toBe("100");
		expect(res.body).toBeNull();
	});
});
