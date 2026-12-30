import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import wails from "@wailsio/runtime/plugins/vite";

// https://vitejs.dev/config/
export default defineConfig({
  resolve: {
    alias: {
      "@wasm-audio-decoders/opus-ml": fileURLToPath(
        new URL("./src/stubs/opus-ml.ts", import.meta.url),
      ),
    },
  },
  server: {
    host: "127.0.0.1",
    port: Number(process.env.WAILS_VITE_PORT) || 9245,
    strictPort: true,
    // The language catalog lives in the repository's preferences folder, outside frontend/.
    fs: { allow: [".."] },
  },
  plugins: [react(), wails("./bindings")],
  build: {
    target: "safari15",
    cssTarget: "safari15",
    rolldownOptions: {
      output: {
        // Split heavy optional vendor libraries into dedicated async chunks so the
        // initial page load never eagerly preloads emoji-picker-react, KaTeX,
        // highlight.js, or the Ogg Opus decoder. Keep react-vendor at highest
        // priority so optional chunks never absorb React.
        codeSplitting: {
          groups: [
            { name: "preload-helper", test: /vite[\\/]preload-helper/, priority: 50 },
            { name: "react-vendor", test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 40 },
            { name: "katex", test: /[\\/]node_modules[\\/](katex|remark-math|rehype-katex|mdast-util-math|micromark-extension-math)[\\/]/, priority: 30 },
            { name: "highlight", test: /[\\/]node_modules[\\/](highlight\.js|lowlight|rehype-highlight)[\\/]/, priority: 30 },
            { name: "emoji", test: /[\\/]node_modules[\\/]emoji-picker-react[\\/]/, priority: 25 },
            { name: "ogg-opus", test: /[\\/]node_modules[\\/](ogg-opus-decoder|opus-decoder|@wasm-audio-decoders)[\\/]/, priority: 25 },
          ],
        },
      },
    },
  },
});
