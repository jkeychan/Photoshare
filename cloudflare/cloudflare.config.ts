/// <reference types="node" />
import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

// Kept out of the public repo: set in the shell or as GitHub Actions secrets.
const domain = process.env.PHOTOSHARE_DOMAIN;
if (!domain && process.argv.includes("deploy") && !process.argv.includes("--dry-run")) {
	throw new Error(
		"PHOTOSHARE_DOMAIN must be set to deploy, or the Worker would lose its custom domain",
	);
}

export default defineConfig({
	accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
	worker: {
		name: "photoshare",
		compatibilityDate: "2026-11-27",
		entrypoint,
		domains: domain ? [domain] : [],
		workersDev: false,
		previewUrls: false,
		observability: { enabled: true },
		env: {
			MEDIA: bindings.r2({ name: "photoshare-media" }),
			PASSWORD_HASH: bindings.secret(),
			SESSION_KEY: bindings.secret(),
			LOGIN_LIMITER: bindings.rateLimit({ namespace: "1001", simple: { limit: 5, period: 60 } }),
		},
	},
});
