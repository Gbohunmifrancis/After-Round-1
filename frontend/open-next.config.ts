// The Cloudflare build (OpenNext): no incremental cache is needed, the pages are static or rendered on every request.
import { defineCloudflareConfig } from "@opennextjs/cloudflare";

export default defineCloudflareConfig({});
