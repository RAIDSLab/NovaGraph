import type { Config } from "@react-router/dev/config";

export default {
  appDirectory: "src/app",
  buildDirectory: process.env.NOVAGRAPH_BUILD_DIR ?? "build",
  ssr: false,
  future: {
    unstable_optimizeDeps: true,
  },
} satisfies Config;
