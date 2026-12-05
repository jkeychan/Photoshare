const IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "png"]);
const VIDEO_EXTENSIONS = new Set(["mp4", "mov"]);

/** Split a still-encoded URL path remainder into decoded segments; null if any segment is unsafe. */
export function splitPath(raw: string): string[] | null {
	const trimmed = raw.endsWith("/") ? raw.slice(0, -1) : raw;
	if (trimmed === "") return [];
	const segs: string[] = [];
	for (const part of trimmed.split("/")) {
		let seg: string;
		try {
			seg = decodeURIComponent(part);
		} catch {
			return null;
		}
		if (seg === "" || seg === "." || seg === ".." || /[/\\\0]/.test(seg)) return null;
		segs.push(seg);
	}
	return segs;
}

export function encodePath(segs: string[]): string {
	return segs.map(encodeURIComponent).join("/");
}

export function mediaKey(segs: string[]): string {
	return ["media", ...segs].join("/");
}

export function mediaPrefix(segs: string[]): string {
	return ["media", ...segs, ""].join("/");
}

function stem(name: string): string {
	const dot = name.lastIndexOf(".");
	return dot > 0 ? name.slice(0, dot) : name;
}

function extension(name: string): string {
	const dot = name.lastIndexOf(".");
	return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function thumbKey(dirSegs: string[], file: string): string {
	return ["thumbnails", ...dirSegs, `${stem(file)}.jpg`].join("/");
}

export function downloadKey(file: string): string {
	return `downloads/${file}`;
}

export function fileKind(name: string): "image" | "video" | "other" {
	const ext = extension(name);
	if (IMAGE_EXTENSIONS.has(ext)) return "image";
	if (VIDEO_EXTENSIONS.has(ext)) return "video";
	return "other";
}

export function videoMime(name: string): "video/mp4" | "video/quicktime" {
	return extension(name) === "mov" ? "video/quicktime" : "video/mp4";
}
