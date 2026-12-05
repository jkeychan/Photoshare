import { encodePath, fileKind, videoMime } from "./paths.ts";

export interface DirectoryPageProps {
	dir: string[];
	subdirs: string[];
	files: string[];
	page: number;
	totalPages: number;
}

const ESCAPES: Record<string, string> = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	'"': "&quot;",
	"'": "&#39;",
};

export function escapeHtml(s: string): string {
	return s.replace(/[&<>"']/g, (c) => ESCAPES[c]!);
}

function layout(title: string, body: string, loggedIn = true): string {
	const nav = loggedIn
		? `<header>
        <nav class="topnav">
            <a class="nav-logo" href="/"><img src="/static/aa-site-logo.png" alt="Site Logo"></a>
            <a class="logout-link" href="/logout">Logout</a>
        </nav>
    </header>`
		: "";
	return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="robots" content="noindex">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(title)}</title>
    <link rel="stylesheet" href="/static/css/styles.css">
    <link rel="shortcut icon" type="image/x-icon" href="/static/favicon.ico">
    <link rel="apple-touch-icon" sizes="180x180" href="/static/apple-touch-icon.png">
    <link rel="icon" type="image/png" sizes="32x32" href="/static/favicon-32x32.png">
    <link rel="icon" type="image/png" sizes="16x16" href="/static/favicon-16x16.png">
    <link rel="icon" type="image/png" sizes="192x192" href="/static/android-chrome-192x192.png">
    <link rel="icon" type="image/png" sizes="512x512" href="/static/android-chrome-512x512.png">
    <link rel="manifest" href="/static/site.webmanifest">
</head>
<body>
    ${nav}
    <main>
${body}
    </main>
</body>
</html>`;
}

function directoryHref(segs: string[], page?: number): string {
	return `/directory/${encodePath(segs)}/${page === undefined ? "" : `${page}/`}`;
}

export function loginPage(error?: string): string {
	const err = error ? `<p class="error">${escapeHtml(error)}</p>` : "";
	return layout(
		"Login",
		`<div class="login-form">
    <h1>Løgin</h1>
    <form method="post" novalidate>
        <input type="password" id="password" name="password" placeholder="Password" required>
        <input type="submit" value="Login">
    </form>
    ${err}
</div>`,
		false,
	);
}

export function indexPage(dirs: string[]): string {
	const items = dirs
		.map(
			(d) => `    <li class="grid-item">
        <a href="${directoryHref([d])}">
            <img src="/static/folder-icon-design-vector.jpg" alt="Folder Icon">
            <br>
            ${escapeHtml(d)}
        </a>
    </li>`,
		)
		.join("\n");
	return layout(
		"PhotoShare",
		`<div class="logo-container">
    <img src="/static/aa-site-logo.png" alt="Site Logo" class="logo">
</div>
<h1>Directories:</h1>
<ul class="grid-container">
${items}
</ul>`,
	);
}

function fileItem(dir: string[], file: string): string {
	const mediaUrl = `/static/media/${encodePath([...dir, file])}`;
	const name = escapeHtml(file);
	switch (fileKind(file)) {
		case "image":
			return `<a href="${mediaUrl}">
            <img src="/thumb/${encodePath([...dir, file])}" alt="${name}" loading="lazy">
        </a>`;
		case "video":
			return `<div class="video-wrapper">
            <video width="320" height="240" controls preload="metadata">
                <source src="${mediaUrl}" type="${videoMime(file)}">
                Your browser does not support the video tag.
            </video>
            <a class="video-download-link" href="${mediaUrl}" download="${name}">${escapeHtml(file.replace(/\.[^.]*$/, ""))}</a>
        </div>`;
		default:
			return `<a href="${mediaUrl}">${name}</a>`;
	}
}

function pagination(dir: string[], page: number, totalPages: number): string {
	if (totalPages <= 1) return "";
	const back =
		page > 1
			? `<a href="${directoryHref(dir, 1)}">First</a>
        <a href="${directoryHref(dir, page - 1)}">Previous</a>`
			: "";
	const forward =
		page < totalPages
			? `<a href="${directoryHref(dir, page + 1)}">Next</a>
        <a href="${directoryHref(dir, totalPages)}">Last</a>`
			: "";
	return `<nav class="pagination">
        ${back}
        <span>Page ${page} of ${totalPages}</span>
        ${forward}
    </nav>`;
}

export function directoryPage(p: DirectoryPageProps): string {
	const title = escapeHtml(p.dir.join("/"));
	const subdirs = p.subdirs.map(
		(s) => `    <article class="grid-item">
        <a href="${directoryHref([...p.dir, s])}">
            <img src="/static/folder-icon-design-vector.jpg" alt="${escapeHtml(s)}" loading="lazy">
            <span>${escapeHtml(s)}</span>
        </a>
    </article>`,
	);
	const files = p.files.map(
		(f) => `    <article class="grid-item">
        ${fileItem(p.dir, f)}
    </article>`,
	);
	const items = [...subdirs, ...files];
	return layout(
		p.dir.join("/"),
		`<h1>${title}</h1>
<div class="pagination-container">
    ${pagination(p.dir, p.page, p.totalPages)}
</div>
<section class="grid-container">
${items.length ? items.join("\n") : "    <p>No files or directories found.</p>"}
</section>`,
	);
}

export function downloadsPage(files: string[]): string {
	const items = files.length
		? files
				.map(
					(f) => `    <article class="grid-item">
        <a href="/download/${encodeURIComponent(f)}/" download="${escapeHtml(f)}">${escapeHtml(f)}</a>
    </article>`,
				)
				.join("\n")
		: "    <p>No files available for download.</p>";
	return layout(
		"Downloads",
		`<h1>Downloads</h1>\n<section class="grid-container">\n${items}\n</section>`,
	);
}

export function errorPage(message: string): string {
	return layout("Error", `<h1>Error</h1>\n<p>${escapeHtml(message)}</p>`);
}
