import { env } from "cloudflare:workers";
import { clearSessionCookie, createSessionCookie, isValidSession, verifyPassword } from "./auth.ts";
import { directoryPage, downloadsPage, errorPage, indexPage, loginPage } from "./html.ts";
import {
	downloadKey,
	fileKind,
	mediaKey,
	mediaPrefix,
	splitPath,
	thumbKey,
	videoMime,
} from "./paths.ts";
import { listChildren, objectResponse } from "./storage.ts";

const PAGE_SIZE = 10;

const SECURITY_HEADERS: Record<string, string> = {
	"Strict-Transport-Security": "max-age=63072000; includeSubDomains",
	"X-Frame-Options": "SAMEORIGIN",
	"X-Content-Type-Options": "nosniff",
	"Referrer-Policy": "no-referrer-when-downgrade",
	"Content-Security-Policy":
		"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; media-src 'self';",
	"X-Robots-Tag": "noindex",
};

function html(body: string, status = 200, headers: Record<string, string> = {}): Response {
	return new Response(body, {
		status,
		headers: { "Content-Type": "text/html; charset=utf-8", ...headers },
	});
}

function redirect(location: string, headers: Record<string, string> = {}): Response {
	return new Response(null, { status: 302, headers: { Location: location, ...headers } });
}

const notFound = (): Response => html(errorPage("Page not found."), 404);
const badRequest = (status = 400): Response => html(errorPage("Bad request."), status);

function now(): number {
	return Math.floor(Date.now() / 1000);
}

async function login(request: Request): Promise<Response> {
	if (request.headers.get("Origin") !== new URL(request.url).origin) {
		return badRequest(403);
	}
	const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
	if (!(await env.LOGIN_LIMITER.limit({ key: ip })).success) {
		return html(loginPage("Too many login attempts. Try again in a minute."), 429);
	}
	const password = (await request.formData()).get("password");
	if (typeof password === "string" && (await verifyPassword(password, env.PASSWORD_HASH))) {
		return redirect("/", { "Set-Cookie": await createSessionCookie(env.SESSION_KEY, now()) });
	}
	return html(loginPage("Login failed."), 401);
}

/** Split the path after *prefix* and hand non-empty, safe segments to *handler*. */
function withSegments(
	path: string,
	prefix: string,
	handler: (segs: string[]) => Promise<Response>,
): Response | Promise<Response> {
	const segs = splitPath(path.slice(prefix.length));
	if (!segs) return badRequest();
	if (segs.length === 0) return notFound();
	return handler(segs);
}

async function showDirectory(segs: string[]): Promise<Response> {
	// Like Flask's `/directory/<path>/<int:page>/`, a trailing numeric segment is a page number.
	let page = 1;
	if (segs.length > 1 && /^\d+$/.test(segs.at(-1)!)) page = Number(segs.pop());
	const { files, dirs } = await listChildren(env.MEDIA, mediaPrefix(segs));
	if (files.length === 0 && dirs.length === 0) return notFound();
	return html(
		directoryPage({
			dir: segs,
			subdirs: page === 1 ? dirs : [],
			files: files.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
			page,
			totalPages: Math.max(1, Math.ceil(files.length / PAGE_SIZE)),
		}),
	);
}

async function serve(
	request: Request,
	key: string,
	opts: Parameters<typeof objectResponse>[3] = {},
): Promise<Response> {
	return (await objectResponse(env.MEDIA, key, request, opts)) ?? notFound();
}

async function authedRoute(request: Request, path: string): Promise<Response> {
	if (path === "/") return html(indexPage((await listChildren(env.MEDIA, "media/")).dirs));
	if (path === "/downloads/")
		return html(downloadsPage((await listChildren(env.MEDIA, "downloads/")).files));
	if (path.startsWith("/directory/")) return withSegments(path, "/directory/", showDirectory);
	if (path.startsWith("/static/media/")) {
		return withSegments(path, "/static/media/", (segs) => {
			const file = segs.at(-1)!;
			return serve(request, mediaKey(segs), {
				contentType: fileKind(file) === "video" ? videoMime(file) : undefined,
			});
		});
	}
	if (path.startsWith("/thumb/")) {
		return withSegments(path, "/thumb/", (segs) =>
			serve(request, thumbKey(segs.slice(0, -1), segs.at(-1)!), { contentType: "image/jpeg" }),
		);
	}
	if (path.startsWith("/download/")) {
		return withSegments(path, "/download/", async (segs) =>
			segs.length === 1
				? serve(request, downloadKey(segs[0]!), { attachmentName: segs[0] })
				: notFound(),
		);
	}
	return notFound();
}

async function route(request: Request): Promise<Response> {
	const path = new URL(request.url).pathname;
	if (path === "/" && request.method === "POST") return login(request);
	if (path === "/logout") {
		return redirect("/", { "Set-Cookie": clearSessionCookie });
	}
	const authed = await isValidSession(request.headers.get("Cookie"), env.SESSION_KEY, now());
	if (!authed) return path === "/" ? html(loginPage()) : redirect("/");
	return authedRoute(request, path);
}

export default {
	async fetch(request) {
		const response = await route(request);
		for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
			response.headers.set(name, value);
		}
		return response;
	},
} satisfies ExportedHandler<Env>;
