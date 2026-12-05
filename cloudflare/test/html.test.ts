import { describe, expect, it } from "vite-plus/test";
import {
	directoryPage,
	downloadsPage,
	errorPage,
	escapeHtml,
	indexPage,
	loginPage,
} from "../src/html.ts";

const SHOW = ["2025", "Show #1"];

describe("escapeHtml", () => {
	it("escapes all five HTML-special characters", () => {
		expect(escapeHtml(`<a href="x">&'`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
	});
});

describe("loginPage", () => {
	it("posts a password field and has no logged-in nav", () => {
		const html = loginPage();
		expect(html).toContain('<form method="post"');
		expect(html).toContain('name="password"');
		expect(html).not.toContain("/logout");
	});

	it("shows an error message escaped", () => {
		expect(loginPage("Login failed.")).toContain("Login failed.");
		expect(loginPage("<b>")).toContain("&lt;b&gt;");
	});
});

describe("indexPage", () => {
	it("links each album with an encoded path and shows the logout nav", () => {
		const html = indexPage(["2025", "A & B"]);
		expect(html).toContain('href="/directory/2025/"');
		expect(html).toContain('href="/directory/A%20%26%20B/"');
		expect(html).toContain("A &amp; B");
		expect(html).toContain('href="/logout"');
	});
});

describe("directoryPage", () => {
	const page = (overrides: Partial<Parameters<typeof directoryPage>[0]> = {}) =>
		directoryPage({ dir: SHOW, subdirs: [], files: [], page: 1, totalPages: 1, ...overrides });

	it("renders images as thumbnail links to the full media", () => {
		const html = page({ files: ["IMG 1.JPG"] });
		expect(html).toContain('href="/static/media/2025/Show%20%231/IMG%201.JPG"');
		expect(html).toContain('src="/thumb/2025/Show%20%231/IMG%201.JPG"');
	});

	it("renders videos with the right MIME type, metadata preload and a download link", () => {
		const html = page({ files: ["A.MOV"] });
		expect(html).toContain('src="/static/media/2025/Show%20%231/A.MOV"');
		expect(html).toContain('type="video/quicktime"');
		expect(html).toContain('preload="metadata"');
		expect(html).toContain('class="video-download-link"');
		expect(html).toContain('download="A.MOV"');
	});

	it("links other files plainly", () => {
		expect(page({ files: ["notes.txt"] })).toContain(
			'href="/static/media/2025/Show%20%231/notes.txt"',
		);
	});

	it("escapes hostile file names", () => {
		const html = page({ files: ["<script>.jpg"] });
		expect(html).toContain("&lt;script&gt;.jpg");
		expect(html).not.toContain("<script>");
	});

	it("links sub-albums", () => {
		expect(page({ subdirs: ["Act 2"] })).toContain('href="/directory/2025/Show%20%231/Act%202/"');
	});

	it("shows Next/Last but not First/Previous on page 1 of 3", () => {
		const html = page({ files: ["a.jpg"], totalPages: 3 });
		expect(html).toContain("Page 1 of 3");
		expect(html).not.toContain(">First<");
		expect(html).toContain('href="/directory/2025/Show%20%231/2/"');
		expect(html).toContain('href="/directory/2025/Show%20%231/3/"');
	});

	it("shows First/Previous but not Next/Last on the last page", () => {
		const html = page({ files: ["a.jpg"], page: 3, totalPages: 3 });
		expect(html).toContain(">First<");
		expect(html).toContain('href="/directory/2025/Show%20%231/1/"');
		expect(html).not.toContain(">Next<");
	});

	it("hides pagination for a single page and says when the album is empty", () => {
		const html = page();
		expect(html).not.toContain("Page 1 of 1");
		expect(html).toContain("No files or directories found.");
	});
});

describe("downloadsPage", () => {
	it("links each download and handles an empty list", () => {
		expect(downloadsPage(["prog ram.pdf"])).toContain('href="/download/prog%20ram.pdf/"');
		expect(downloadsPage([])).toContain("No files available for download.");
	});
});

describe("errorPage", () => {
	it("shows the escaped message", () => {
		expect(errorPage("Page not found.")).toContain("<p>Page not found.</p>");
	});
});
