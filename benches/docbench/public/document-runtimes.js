(() => {
  "use strict";

  const assets = new Map([
    ["md", ["marked.umd.js", "marked", "Markdown parser"]],
    ["yaml", ["js-yaml.min.js", "jsyaml", "YAML parser"]],
    ["json5", ["json5.min.js", "JSON5", "JSON5 parser"]],
    ["toml", ["smol-toml.js", "smolToml", "TOML parser"]],
    ["repair", ["jsonrepair.min.js", "JSONRepair", "JSON repair engine"]],
    ["pdf", ["pdf-lib.min.js", "PDFLib", "PDF editing engine"]],
  ]);
  const pending = new Map();

  function get(kind) {
    return globalThis[assets.get(kind)?.[1]];
  }

  async function loadAsset(kind, [filename, , label]) {
    const embedded = document.querySelector(`[data-docbench-runtime="${kind}"]`);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      let source = embedded?.textContent;
      if (source == null) {
        const response = await fetch(`/vendor/${filename}`, {
          mode: "same-origin", redirect: "error", signal: controller.signal,
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        source = await response.text();
      }
      const script = document.createElement("script");
      script.textContent = source;
      document.head.append(script);
      script.remove();
      const runtime = get(kind);
      if (!runtime) throw new Error("Runtime did not initialize.");
      return runtime;
    } catch (error) {
      throw new Error(`Could not load the ${label}. Try again.`, { cause: error });
    } finally {
      clearTimeout(timeout);
    }
  }

  function load(kind) {
    const asset = assets.get(kind);
    if (!asset) return Promise.resolve();
    const runtime = get(kind);
    if (runtime) return Promise.resolve(runtime);
    if (!pending.has(kind)) {
      pending.set(kind, loadAsset(kind, asset).finally(() => pending.delete(kind)));
    }
    return pending.get(kind);
  }

  globalThis.DocBenchRuntimes = Object.freeze({ get, load, needs: (kind) => assets.has(kind) && !get(kind) });
})();
