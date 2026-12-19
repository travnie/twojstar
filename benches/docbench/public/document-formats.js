(() => {
  "use strict";

  const definitions = Object.freeze({
    txt: Object.freeze({ label: "Plain text", preferredExtension: "txt", mime: "text/plain;charset=utf-8", raw: true }),
    csv: Object.freeze({ label: "CSV", preferredExtension: "csv", mime: "text/csv;charset=utf-8", raw: true }),
    html: Object.freeze({ label: "HTML source", preferredExtension: "html", mime: "text/html;charset=utf-8", raw: true }),
    md: Object.freeze({ label: "Markdown", preferredExtension: "md", mime: "text/markdown;charset=utf-8", raw: false }),
    json: Object.freeze({ label: "JSON", preferredExtension: "json", mime: "application/json;charset=utf-8", raw: false }),
    jsonc: Object.freeze({ label: "JSONC", preferredExtension: "jsonc", mime: "application/json;charset=utf-8", raw: false }),
    json5: Object.freeze({ label: "JSON5", preferredExtension: "json5", mime: "application/json5;charset=utf-8", raw: false }),
    jsonl: Object.freeze({ label: "JSONL", preferredExtension: "jsonl", mime: "application/x-ndjson;charset=utf-8", raw: false }),
    yaml: Object.freeze({ label: "YAML", preferredExtension: "yaml", mime: "application/yaml;charset=utf-8", raw: false }),
    toml: Object.freeze({ label: "TOML", preferredExtension: "toml", mime: "application/toml;charset=utf-8", raw: false }),
    xml: Object.freeze({ label: "XML", preferredExtension: "xml", mime: "application/xml;charset=utf-8", raw: false }),
    svg: Object.freeze({ label: "SVG", preferredExtension: "svg", mime: "image/svg+xml;charset=utf-8", raw: false }),
    ini: Object.freeze({ label: "INI / config", preferredExtension: "ini", mime: "text/plain;charset=utf-8", raw: true }),
    shell: Object.freeze({ label: "Shell script", preferredExtension: "sh", mime: "text/x-shellscript;charset=utf-8", raw: true }),
    powershell: Object.freeze({ label: "PowerShell", preferredExtension: "ps1", mime: "text/plain;charset=utf-8", raw: true }),
    batch: Object.freeze({ label: "Batch / CMD", preferredExtension: "cmd", mime: "text/plain;charset=utf-8", raw: true }),
    env: Object.freeze({ label: "Environment / .env", preferredExtension: "env", mime: "text/plain;charset=utf-8", raw: true }),
    playlist: Object.freeze({ label: "Playlist / M3U8", preferredExtension: "m3u8", mime: "application/vnd.apple.mpegurl;charset=utf-8", raw: true }),
    config: Object.freeze({ label: "Config / dotfile", preferredExtension: "conf", mime: "text/plain;charset=utf-8", raw: true }),
  });

  const extensionToFormat = Object.freeze({
    txt: "txt", text: "txt", log: "txt", out: "txt",
    csv: "csv", html: "html", htm: "html", tsv: "txt", css: "txt", js: "txt", ts: "txt",
    py: "txt", rs: "txt", kt: "txt", java: "txt",
    md: "md", markdown: "md",
    json: "json", jsonc: "jsonc", json5: "json5", jsonl: "jsonl", ndjson: "jsonl",
    yml: "yaml", yaml: "yaml",
    toml: "toml",
    xml: "xml", xspf: "xml", xmltv: "xml", svg: "svg",
    ini: "ini", desktop: "ini",
    sh: "shell", bash: "shell", zsh: "shell", fish: "shell",
    ps1: "powershell", psm1: "powershell", psd1: "powershell",
    bat: "batch", cmd: "batch",
    env: "env",
    m3u: "playlist", m3u8: "playlist", pls: "playlist", cue: "playlist",
    conf: "config", cfg: "config", config: "config",
    properties: "config", prop: "config", repo: "config", list: "config", sources: "config",
    service: "config", socket: "config", target: "config", timer: "config",
    mount: "config", automount: "config", path: "config", slice: "config", scope: "config",
    gradle: "config", kts: "config", pro: "config", rules: "config",
  });

  const filenameToFormat = Object.freeze({
    ".bashrc": "shell",
    ".bash_profile": "shell",
    ".bash_aliases": "shell",
    ".profile": "shell",
    ".zshrc": "shell",
    ".zprofile": "shell",
    ".zshenv": "shell",
    ".env": "env",
    ".editorconfig": "ini",
    ".gitconfig": "ini",
    ".gitmodules": "ini",
    ".gitignore": "config",
    ".gitattributes": "config",
    ".dockerignore": "config",
    ".npmrc": "config",
    ".yarnrc": "config",
    ".wgetrc": "config",
    ".curlrc": "config",
    ".inputrc": "config",
    ".nanorc": "config",
    ".htaccess": "config",
    "dockerfile": "config",
    "containerfile": "config",
    "makefile": "config",
    "build.prop": "config",
    "gradle.properties": "config",
    "local.properties": "config",
  });

  const formatIds = Object.freeze(Object.keys(definitions));

  function basename(name) {
    return String(name || "").replaceAll("\\", "/").split("/").at(-1).toLowerCase();
  }

  function formatHintFromFilename(name) {
    const base = basename(name);
    if (!base) return null;
    if (Object.hasOwn(filenameToFormat, base)) return filenameToFormat[base];
    if (base.startsWith(".env.")) return "env";
    const dot = base.lastIndexOf(".");
    if (dot < 0 || dot === base.length - 1) return null;
    const extension = base.slice(dot + 1);
    return Object.hasOwn(extensionToFormat, extension) ? extensionToFormat[extension] : null;
  }

  function formatFromFilename(name) {
    return formatHintFromFilename(name) || "txt";
  }

  const MAX_SNIFF_CHARS = 256 * 1024;

  function detectPlaylistContent(source, trimmed) {
    if (/^#EXTM3U(?:\s|$)/iu.test(trimmed)) return "playlist";
    if (/^\[playlist\]\s*$/imu.test(source) && /^File\d+\s*=/imu.test(source)) return "playlist";
    return null;
  }

  function detectScriptContent(source, trimmed) {
    if (/^#![^\r\n]*(?:\b(?:ba|da|k|z)?sh\b|\bfish\b)/iu.test(trimmed)) return "shell";
    if (/^#![^\r\n]*(?:\bpwsh\b|\bpowershell\b)/iu.test(trimmed)) return "powershell";
    if (/^@echo\s+off\b/imu.test(source) || /%~dp0/iu.test(source)) return "batch";
    if (/^#requires\s+-/imu.test(source)
      || (/^\s*param\s*\(/imu.test(source) && /\$(?:PSScriptRoot|env:)/iu.test(source))) {
      return "powershell";
    }
    return null;
  }

  function xmlPreviewSource(text) {
    // Bound synchronous parsing; keep syntax and source error offsets intact.
    if (text.length > 2 * 1024 * 1024) throw new Error("XML exceeds the 2 Mi-character parsing limit.");
    const prolog = /(?:[ \t\r\n]+|<\?[\s\S]*?\?>|<!--[\s\S]*?-->)/y;
    function skipProlog(start) {
      let offset = start;
      while (offset < text.length) {
        prolog.lastIndex = offset;
        if (!prolog.exec(text)) break;
        offset = prolog.lastIndex;
      }
      return offset;
    }
    const offset = skipProlog(text.charCodeAt(0) === 0xfeff ? 1 : 0);
    if (!text.startsWith("<!DOCTYPE", offset)) return text;
    // Preserve the declared root but mask external IDs; no external DTD or entity subset.
    const simpleDoctype = /(<!DOCTYPE[ \t\r\n]+[^\s<>\[\]"']+)(?:[ \t\r\n]+(?:SYSTEM[ \t\r\n]+(?:"[^"]*"|'[^']*')|PUBLIC[ \t\r\n]+(?:"[^"]*"|'[^']*')[ \t\r\n]+(?:"[^"]*"|'[^']*')))?[ \t\r\n]*>/y;
    simpleDoctype.lastIndex = offset;
    const match = simpleDoctype.exec(text);
    if (!match) throw new Error("XML DTD subsets are not supported in preview.");
    const end = simpleDoctype.lastIndex;
    if (text.startsWith("<!DOCTYPE", skipProlog(end))) throw new Error("Duplicate XML DOCTYPE.");
    const prefixEnd = offset + match[1].length;
    const externalId = text.slice(prefixEnd, end - 1);
    // Reject invalid XML characters before masking external identifiers.
    for (const char of externalId) {
      const point = char.codePointAt(0);
      if (point !== 0x9 && point !== 0xa && point !== 0xd
        && !(point >= 0x20 && point <= 0xd7ff)
        && !(point >= 0xe000 && point <= 0xfffd)
        && !(point >= 0x10000 && point <= 0x10ffff)) {
        throw new Error("Invalid XML character in DOCTYPE.");
      }
    }
    return text.slice(0, prefixEnd) + externalId.replace(/[^\r\n]/g, " ") + text.slice(end - 1);
  }

  function xmlDoctypeMatchesRoot(doc) {
    return !doc.doctype || doc.doctype.name === doc.documentElement?.nodeName;
  }

  function detectSvgContent(trimmed) {
    return /^(?:<\?xml[^>]*>\s*)?(?:<!DOCTYPE[^>]*>\s*)?<svg(?:\s|>)/iu.test(trimmed)
      ? "svg"
      : null;
  }

  function detectTomlContent(source) {
    // Conservative TOML-only signals; generic key=value text stays INI.
    // Signals avoid JSON shapes: named [[tables]], dotted keys with =,
    // unquoted datetimes and multiline basic/literal strings.
    if (/^\s*\[\[[A-Za-z0-9_.-]+\]\]\s*$/mu.test(source)) {
      // Valid JSON arrays-of-arrays ([[1]], [[true]]) must stay JSON.
      try {
        JSON.parse(source);
        return null;
      } catch {
        // Multi-line JSONL ([[1]]\n[[2]]) is not one JSON value; when every
        // line is a JSON value starting with { or [, stay JSON-family and let
        // the JSONL/JSON detectors take over instead of claiming TOML.
        const lines = source.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
        const allJsonLines = lines.length > 1 && lines.every((line) => {
          if (!/^[{[]/u.test(line)) return false;
          try {
            JSON.parse(line);
            return true;
          } catch {
            return false;
          }
        });
        if (allJsonLines) return null;
        return "toml";
      }
    }
    // Dotted keys only count with a TOML-shaped value, so INI content such as
    // "log.level=debug" keeps its INI detection.
    if (/^\s*[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+\s*=\s*(?:["'\d\[{+-]|true\b|false\b|inf\b|nan\b)/mu.test(source)) return "toml";
    if (/^\s*[A-Za-z0-9_-]+\s*=\s*\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/mu.test(source)) return "toml";
    if (/^\s*[A-Za-z0-9_-]+\s*=\s*(?:'''|""")/mu.test(source)) return "toml";
    return null;
  }

  function detectXmlContent(trimmed) {
    return /^<\?xml\b/iu.test(trimmed) || /^<(?:rss|feed|tv|playlist)\b/iu.test(trimmed)
      ? "xml"
      : null;
  }

  function detectJsonLines(nonEmptyLines) {
    if (nonEmptyLines.length < 2 || nonEmptyLines.length > 100) return null;
    const valid = nonEmptyLines.every((line) => {
      if (!/^[{[]/u.test(line)) return false;
      try {
        JSON.parse(line);
        return true;
      } catch {
        return false;
      }
    });
    return valid ? "jsonl" : null;
  }

  function detectJsonFamily(source, trimmed) {
    if (!/^[{[]/u.test(trimmed)) return null;
    if (source.length < MAX_SNIFF_CHARS) {
      try {
        JSON.parse(source);
        return "json";
      } catch {
        // Try conservative JSON-family signatures below.
      }
    }
    if (/(?:^|[{,]\s*)[A-Za-z_$][\w$]*\s*:/mu.test(source)
      || /'(?:[^'\\]|\\.)*'/u.test(source)) {
      return "json5";
    }
    if (/(^|[^:])\/\/[^\r\n]*$|\/\*[\s\S]*?\*\/|,\s*[}\]]/mu.test(source)) {
      return "jsonc";
    }
    return null;
  }

  function detectYamlContent(source, trimmed) {
    if (/^%YAML(?:\s|$)/iu.test(trimmed)) return "yaml";
    return /^---\s*(?:\r?\n|$)/u.test(trimmed) && /^\s*[\w.-]+\s*:/mu.test(source)
      ? "yaml"
      : null;
  }

  function detectIniContent(source) {
    if (/^\[playlist\]\s*$/imu.test(source)) return "playlist";
    return /^\s*\[[^\]\r\n]+\]\s*$/mu.test(source)
      && /^\s*[^#;\s][^=\r\n]*\s*=.+$/mu.test(source)
      ? "ini"
      : null;
  }

  function detectEnvContent(nonEmptyLines) {
    const envLines = nonEmptyLines.filter((line) => !line.startsWith("#"));
    if (envLines.length < 2) return null;
    return envLines.every((line) => /^(?:export\s+)?[A-Z_][A-Z0-9_]*\s*=/u.test(line))
      ? "env"
      : null;
  }

  function detectMarkdownContent(source) {
    const signals = [
      /^#{1,6}\s+\S/mu.test(source),
      /^(?:\x60\x60\x60|~~~)/mu.test(source),
      /\[[^\]\r\n]+\]\([^\r\n)]+\)/u.test(source),
      /^\s*[-*+]\s+\S/mu.test(source),
    ].filter(Boolean).length;
    return signals >= 2 ? "md" : null;
  }

  function formatFromContent(text) {
    const source = String(text || "").slice(0, MAX_SNIFF_CHARS);
    const trimmed = source.trimStart();
    if (!trimmed) return null;

    const nonEmptyLines = source
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter(Boolean);

    for (const detector of [
      () => detectPlaylistContent(source, trimmed),
      () => detectScriptContent(source, trimmed),
      () => detectSvgContent(trimmed),
      () => detectXmlContent(trimmed),
      () => detectTomlContent(source),
      () => detectJsonLines(nonEmptyLines),
      () => detectJsonFamily(source, trimmed),
      () => detectYamlContent(source, trimmed),
      () => detectIniContent(source),
      () => detectEnvContent(nonEmptyLines),
      () => detectMarkdownContent(source),
    ]) {
      const detected = detector();
      if (detected) return detected;
    }
    return null;
  }

  // smol-toml range-checks date fields but lets impossible calendar days
  // (2020-02-30) roll over silently. Scan date tokens in value position,
  // outside strings and comments, and reject impossible days.
  function validateTomlCalendarDates(source) {
    const text = String(source || "");
    const daysInMonth = (year, month) => {
      if (month === 2) {
        const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
        return leap ? 29 : 28;
      }
      return [4, 6, 9, 11].includes(month) ? 30 : 31;
    };
    let state = "code";
    let prior = "";
    let line = 1;
    let lineStart = 0;
    for (let i = 0; i < text.length; i += 1) {
      const char = text[i];
      if (char === "\n") {
        line += 1;
        lineStart = i + 1;
        if (state !== "mlBasic" && state !== "mlLiteral") state = "code";
        continue;
      }
      if (state === "comment") continue;
      // `prior` tracks the last significant code character seen so far, one
      // forward pass: a finished string counts as a value token (`"`), comments
      // and whitespace are invisible, `[` is transparent. Strings and comments
      // are therefore never re-scanned, so `#` inside a string cannot be mistaken
      // for a comment start.
      if (state === "basic") {
        if (char === "\\") {
          // An escaped newline still advances the line counter, otherwise
          // later error positions drift.
          if (text[i + 1] === "\n") { line += 1; lineStart = i + 2; }
          i += 1;
        }
        else if (char === '"') { state = "code"; prior = '"'; }
        continue;
      }
      if (state === "literal") {
        if (char === "'") { state = "code"; prior = "'"; }
        continue;
      }
      if (state === "mlBasic") {
        if (char === "\\") {
          // Line-ending backslash is legal here; keep line numbers exact.
          if (text[i + 1] === "\n") { line += 1; lineStart = i + 2; }
          i += 1;
        }
        else if (text.startsWith('"""', i)) {
          // Up to two extra quotes right before the closing delimiter are string content.
          let end = i + 3;
          while (end < i + 5 && text[end] === '"') end += 1;
          state = "code"; prior = '"'; i = end - 1;
        }
        continue;
      }
      if (state === "mlLiteral") {
        if (text.startsWith("'''", i)) {
          let end = i + 3;
          while (end < i + 5 && text[end] === "'") end += 1;
          state = "code"; prior = "'"; i = end - 1;
        }
        continue;
      }
      if (char === "#") { state = "comment"; continue; }
      if (char === '"') {
        if (text.startsWith('"""', i)) { state = "mlBasic"; i += 2; } else state = "basic";
        continue;
      }
      if (char === "'") {
        if (text.startsWith("'''", i)) { state = "mlLiteral"; i += 2; } else state = "literal";
        continue;
      }
      if (char === " " || char === "\t" || char === "\r" || char === "[") continue;
      const dateMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(text.slice(i, i + 10));
      if (!dateMatch) { prior = char; continue; }
      // Value position only: the last significant character must be = or , —
      // [ is transparent (array values and table headers both use it) and
      // whitespace including newlines is skipped, so dates inside multiline
      // arrays are validated while date-shaped table headers ([2020-02-30])
      // and bare keys are not.
      const valuePosition = prior === "=" || prior === ",";
      prior = "0";
      if (!valuePosition) { i += 9; continue; }
      // A date-shaped prefix of a longer bare/dotted key (2020-02-30.x, 2020-02-300)
      // is not a date value. T/t stays allowed: it starts a datetime time part.
      const next = text[i + 10];
      if (next !== undefined && /[0-9A-Za-z_.-]/u.test(next) && next !== "T" && next !== "t") {
        i += 9;
        continue;
      }
      // A date followed by = is a bare key (inline tables separate keys with
      // commas), not a value.
      let after = i + 10;
      while (after < text.length && (text[after] === " " || text[after] === "\t")) after += 1;
      if (text[after] === "=") { i += 9; continue; }
      const year = Number(dateMatch[1]);
      const month = Number(dateMatch[2]);
      const day = Number(dateMatch[3]);
      if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
        return {
          message: `Invalid calendar date ${dateMatch[0]}.`,
          position: { line, column: i - lineStart + 1 },
        };
      }
      i += 9;
    }
    return null;
  }

  const PARSER_ERROR_NAMESPACES = new Set([
    "http://www.mozilla.org/newlayout/xml/parsererror.xml",
    "http://www.w3.org/1999/xhtml",
  ]);

  // Blink embeds <parsererror> inside the partially parsed document (with an
  // inline style attribute) instead of returning an error-rooted document, so
  // root-only checks miss it. Search the whole tree, any namespace.
  function findXmlParserError(doc) {
    const isParserError = (node) => node?.localName === "parsererror"
      && PARSER_ERROR_NAMESPACES.has(node.namespaceURI);
    if (isParserError(doc?.documentElement)) return doc.documentElement;
    const byNamespace = doc?.getElementsByTagNameNS?.("*", "parsererror");
    if (byNamespace) {
      for (const node of byNamespace) {
        if (isParserError(node)) return node;
      }
    }
    const byName = doc?.getElementsByTagName?.("parsererror");
    if (byName) {
      for (const node of byName) {
        if (isParserError(node)) return node;
      }
    }
    return null;
  }

  function detectFormat(name, text) {
    const filenameFormat = formatHintFromFilename(name);
    if (filenameFormat && filenameFormat !== "txt") return filenameFormat;
    return formatFromContent(text) || filenameFormat || "txt";
  }

  function preferredExtension(format) {
    return definitions[format]?.preferredExtension || definitions.txt.preferredExtension;
  }

  function labelFor(format) {
    return definitions[format]?.label || definitions.txt.label;
  }

  function isRaw(format) {
    return definitions[format]?.raw === true;
  }

  function mimeFor(name, format = formatFromFilename(name)) {
    const base = basename(name);
    if (base.endsWith(".m3u")) return "audio/x-mpegurl;charset=utf-8";
    if (base.endsWith(".m3u8")) return "application/vnd.apple.mpegurl;charset=utf-8";
    if (base.endsWith(".pls")) return "audio/x-scpls;charset=utf-8";
    if (base.endsWith(".xspf")) return "application/xspf+xml;charset=utf-8";
    return definitions[format]?.mime || definitions.txt.mime;
  }

  globalThis.DocBenchTextFormats = Object.freeze({
    definitions,
    formatIds,
    formatFromFilename,
    formatHintFromFilename,
    formatFromContent,
    xmlPreviewSource,
    xmlDoctypeMatchesRoot,
    findXmlParserError,
    detectFormat,
    validateTomlCalendarDates,
    preferredExtension,
    labelFor,
    isRaw,
    mimeFor,
  });
})();