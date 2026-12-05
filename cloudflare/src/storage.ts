export interface Children {
	files: string[];
	dirs: string[];
}

export interface ObjectResponseOptions {
	contentType?: string;
	attachmentName?: string;
}

/** List the immediate files and sub-directories under `prefix` (which ends in "/"). */
export async function listChildren(bucket: R2Bucket, prefix: string): Promise<Children> {
	const files: string[] = [];
	const dirs: string[] = [];
	let cursor: string | undefined;
	do {
		const page = await bucket.list({ prefix, delimiter: "/", cursor });
		for (const obj of page.objects) {
			const name = obj.key.slice(prefix.length);
			if (name !== "") files.push(name);
		}
		for (const p of page.delimitedPrefixes) dirs.push(p.slice(prefix.length, -1));
		cursor = page.truncated ? page.cursor : undefined;
	} while (cursor);
	return { files: files.sort(), dirs: dirs.sort() };
}

function contentRange(range: R2Range, size: number): { start: number; end: number } {
	// R2's runtime range object carries all three fields, some undefined; the union type hides that.
	const { offset, length, suffix } = range as { offset?: number; length?: number; suffix?: number };
	if (suffix !== undefined) return { start: size - suffix, end: size - 1 };
	const start = offset ?? 0;
	return { start, end: Math.min(length !== undefined ? start + length - 1 : size - 1, size - 1) };
}

/** True for a single satisfiable byte range, e.g. "bytes=0-", "bytes=10-19", "bytes=-5". */
function isSatisfiableRange(header: string | null, size: number): boolean {
	const m = header?.match(/^bytes=(\d*)-(\d*)$/);
	if (!m || (m[1] === "" && m[2] === "")) return false;
	return m[1] === "" ? Number(m[2]) > 0 : Number(m[1]) < size;
}

function baseHeaders(obj: R2Object, opts: ObjectResponseOptions): Headers {
	const headers = new Headers();
	obj.writeHttpMetadata(headers);
	headers.set(
		"Content-Type",
		opts.contentType ?? obj.httpMetadata?.contentType ?? "application/octet-stream",
	);
	headers.set("Accept-Ranges", "bytes");
	headers.set("ETag", obj.httpEtag);
	headers.set("Cache-Control", "private, max-age=7776000, immutable");
	if (opts.attachmentName) {
		headers.set(
			"Content-Disposition",
			`attachment; filename*=UTF-8''${encodeURIComponent(opts.attachmentName)}`,
		);
	}
	return headers;
}

/** Stream an R2 object, honouring Range requests; null when the key does not exist. */
export async function objectResponse(
	bucket: R2Bucket,
	key: string,
	request: Request,
	opts: ObjectResponseOptions,
): Promise<Response | null> {
	if (request.method === "HEAD") {
		const head = await bucket.head(key);
		if (!head) return null;
		const headers = baseHeaders(head, opts);
		headers.set("Content-Length", String(head.size));
		return new Response(null, { headers });
	}

	const obj = await bucket.get(key, { range: request.headers });
	if (!obj) return null;

	const headers = baseHeaders(obj, opts);
	const { start, end } = obj.range
		? contentRange(obj.range, obj.size)
		: { start: 0, end: obj.size - 1 };
	// Safari expects 206 for every byte-range request, including whole-file ones. R2 answers a
	// malformed or unsatisfiable Range with the whole object, which goes out as a plain 200.
	if (isSatisfiableRange(request.headers.get("Range"), obj.size)) {
		headers.set("Content-Range", `bytes ${start}-${end}/${obj.size}`);
		headers.set("Content-Length", String(end - start + 1));
		return new Response(obj.body, { status: 206, headers });
	}
	headers.set("Content-Length", String(obj.size));
	return new Response(obj.body, { headers });
}
