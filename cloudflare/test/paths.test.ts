import { describe, expect, it } from "vite-plus/test";
import {
	downloadKey,
	encodePath,
	fileKind,
	mediaKey,
	mediaPrefix,
	splitPath,
	thumbKey,
	videoMime,
} from "../src/paths.ts";

describe("splitPath", () => {
	it("decodes each segment of an encoded album path", () => {
		expect(splitPath("2025/Spring%20Concert%20%232")).toEqual(["2025", "Spring Concert #2"]);
		expect(splitPath("2025/Caf%C3%A9%20%26%20Co%3F%25")).toEqual(["2025", "Café & Co?%"]);
	});

	it("allows a single trailing slash", () => {
		expect(splitPath("2025/Show/")).toEqual(["2025", "Show"]);
	});

	it("returns an empty list for an empty path", () => {
		expect(splitPath("")).toEqual([]);
	});

	it("rejects traversal, empty segments, separators hidden in encoding, and bad encoding", () => {
		for (const bad of [
			"a/../b",
			"./a",
			"a//b",
			"%2e%2e/x",
			"a%5Cb",
			"..%2f..",
			"a%2Fb",
			"a%00b",
			"%E0%A4%A",
			"a//",
		]) {
			expect(splitPath(bad), bad).toBeNull();
		}
	});
});

describe("encodePath", () => {
	it("percent-encodes each segment and round-trips through splitPath", () => {
		const segs = ["2025", "Spring Concert #2", "Café & Co?%"];
		expect(encodePath(["2025", "Spring Concert #2"])).toBe("2025/Spring%20Concert%20%232");
		expect(splitPath(encodePath(segs))).toEqual(segs);
	});
});

describe("R2 keys", () => {
	it("maps media paths and prefixes", () => {
		expect(mediaKey(["2025", "Show", "a.jpg"])).toBe("media/2025/Show/a.jpg");
		expect(mediaPrefix(["2025", "Show"])).toBe("media/2025/Show/");
		expect(mediaPrefix([])).toBe("media/");
	});

	it("maps thumbnails to <stem>.jpg, preserving case", () => {
		expect(thumbKey(["2025", "Show"], "IMG_1.JPG")).toBe("thumbnails/2025/Show/IMG_1.jpg");
		expect(thumbKey([], "a.b.png")).toBe("thumbnails/a.b.jpg");
	});

	it("maps downloads", () => {
		expect(downloadKey("program.pdf")).toBe("downloads/program.pdf");
	});
});

describe("file kinds", () => {
	it("classifies by extension, case-insensitively", () => {
		expect(fileKind("x.Jpeg")).toBe("image");
		expect(fileKind("x.JPG")).toBe("image");
		expect(fileKind("x.png")).toBe("image");
		expect(fileKind("X.MOV")).toBe("video");
		expect(fileKind("x.mp4")).toBe("video");
		expect(fileKind("notes.txt")).toBe("other");
		expect(fileKind("jpg")).toBe("other");
	});

	it("gives the video MIME type", () => {
		expect(videoMime("a.MOV")).toBe("video/quicktime");
		expect(videoMime("a.mp4")).toBe("video/mp4");
	});
});
