import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	accountId: "35199ff581484e47518b4db5918bd22e",
	worker: {
		name: "photoshare",
		compatibilityDate: "2026-11-27",
		entrypoint,
		domains: ["aa.photoshare.me"],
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
