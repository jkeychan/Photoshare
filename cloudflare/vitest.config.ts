import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [
		cloudflareTest({
			config: true,
			miniflare: {
				bindings: {
					// PBKDF2 of "letmein" (1000 iterations, salt "salt"); test-only values.
					PASSWORD_HASH: "pbkdf2_sha256$1000$c2FsdA==$00GLmbtH9ZUhs0ENwNFMlIqxarrzbkZQ2O8RsqeczgY=",
					SESSION_KEY: "test-key",
				},
			},
		}),
	],
});
