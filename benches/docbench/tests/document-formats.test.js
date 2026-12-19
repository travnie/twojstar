"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

const context = {};
context.globalThis = context;
vm.runInNewContext(
  readFileSync(require.resolve("../public/document-formats.js"), "utf8"),
  context,
);

const formats = context.DocBenchTextFormats;
assert.ok(formats);

for (const [filename, expected] of [
  ["notes.txt", "txt"],
  ["server.log", "txt"],
  ["README.md", "md"],
  ["settings.ini", "ini"],
  [".editorconfig", "ini"],
  [".gitconfig", "ini"],
  ["script.sh", "shell"],
  [".bashrc", "shell"],
  [".zshrc", "shell"],
  ["setup.cmd", "batch"],
  ["legacy.BAT", "batch"],
  ["profile.ps1", "powershell"],
  ["module.psm1", "powershell"],
  [".env", "env"],
  [".env.local", "env"],
  ["build.prop", "config"],
  ["gradle.properties", "config"],
  ["service.service", "config"],
  ["rules.pro", "config"],
  ["stations.m3u", "playlist"],
  ["channels.m3u8", "playlist"],
  ["radio.pls", "playlist"],
  ["guide.xspf", "xml"],
  ["guide.xmltv", "xml"],
  ["image.svg", "svg"],
  ["config.toml", "toml"],
  ["something.weird", "txt"],
]) {
  assert.equal(formats.formatFromFilename(filename), expected, filename);
}

assert.equal(formats.preferredExtension("powershell"), "ps1");
assert.equal(formats.preferredExtension("playlist"), "m3u8");
assert.equal(formats.preferredExtension("missing"), "txt");
assert.equal(formats.labelFor("batch"), "Batch / CMD");
assert.equal(formats.isRaw("shell"), true);
assert.equal(formats.isRaw("json"), false);
assert.equal(formats.mimeFor("channels.m3u8"), "application/vnd.apple.mpegurl;charset=utf-8");
assert.equal(formats.mimeFor("stations.m3u"), "audio/x-mpegurl;charset=utf-8");
assert.equal(formats.mimeFor("playlist.xspf"), "application/xspf+xml;charset=utf-8");
assert.ok(formats.formatIds.includes("config"));
assert.ok(formats.formatIds.includes("playlist"));
for (const name of ["constructor", "toString", "hasOwnProperty", "notes.constructor"]) {
  assert.equal(formats.formatHintFromFilename(name), null, name);
}

for (const [filename, content, expected] of [
  ["payload.txt", "{\"ok\":true}", "json"],
  ["records.unknown", "{\"id\":1}\n{\"id\":2}", "jsonl"],
  ["script.txt", "#!/usr/bin/env bash\necho hi", "shell"],
  ["pwsh.txt", "#!/usr/bin/env pwsh\nWrite-Host hi", "powershell"],
  ["setup.txt", "@echo off\r\necho hi", "batch"],
  ["profile.txt", "#requires -Version 7.0\nWrite-Host hi", "powershell"],
  ["stations.txt", "#EXTM3U\n#EXTINF:-1,Radio\nhttps://example.test/stream", "playlist"],
  ["settings.txt", "[core]\neditor=nano", "ini"],
  ["secrets.txt", "API_KEY=abc\nDEBUG=true", "env"],
  ["config.txt", "---\nname: demo\nenabled: true", "yaml"],
  ["feed.txt", "<?xml version=\"1.0\"?><rss></rss>", "xml"],
  ["vector.txt", "<svg xmlns=\"http://www.w3.org/2000/svg\"><circle r=\"1\"/></svg>", "svg"],
  ["vector.txt", "<?xml version=\"1.0\"?>\n<svg viewBox=\"0 0 1 1\"></svg>", "svg"],
  ["notes.txt", "# Title\n\n- one\n- two", "md"],
  ["plain.txt", "just some plain prose", "txt"],
  ["forced.json", "#EXTM3U\nhttps://example.test/live", "json"],
  ["settings.txt", "title = \"demo\"\n[owner]\nname = \"Bartek\"", "ini"],
  ["settings.txt", "[[products]]\nname = \"Hammer\"", "toml"],
  ["settings.txt", "phys.color = \"orange\"", "toml"],
  ["settings.txt", "[core]\nlog.level=debug", "ini"],
  ["settings.txt", "released = 1979-05-27T07:32:00Z", "toml"],
]) {
  assert.equal(formats.detectFormat(filename, content), expected, filename);
}

assert.equal(formats.formatFromContent("plain prose only"), null);
assert.equal(formats.formatFromContent("{foo: 'bar'}"), "json5");
assert.equal(formats.formatFromContent("{\n  // comment\n  \"ok\": true,\n}"), "jsonc");
assert.equal(formats.formatFromContent("<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>"), "svg");
assert.equal(formats.formatFromContent("key = \"value\"\n[section]\nother = 1"), "ini");
assert.equal(formats.formatFromContent("[[tables]]\nkey = 1"), "toml");
assert.equal(formats.formatFromContent("[[1,2]]"), "json");
assert.equal(formats.formatFromContent("[[1]]"), "json");
assert.equal(formats.formatFromContent("[[true]]"), "json");
assert.equal(formats.formatFromContent("[[null]]"), "json");
// Multi-line JSONL whose first line looks like a TOML array table stays JSON.
assert.equal(formats.formatFromContent("[[1]]\n[[2]]"), "jsonl");
assert.equal(formats.formatFromContent("[[1]]\n{\"x\":1}"), "jsonl");

assert.equal(typeof formats.findXmlParserError, "function");
assert.equal(formats.findXmlParserError(null), null);
assert.equal(formats.findXmlParserError({}), null);

// smol-toml rolls impossible calendar days over silently; the editor
// validates them from the source before parsing.
assert.equal(formats.validateTomlCalendarDates("d = 2020-02-30")?.message, "Invalid calendar date 2020-02-30.");
const calendarPosition = formats.validateTomlCalendarDates("d = 2020-02-30")?.position;
assert.equal(calendarPosition?.line, 1);
assert.equal(calendarPosition?.column, 5);
assert.equal(formats.validateTomlCalendarDates("d = 2019-02-29") !== null, true);
assert.equal(formats.validateTomlCalendarDates("d = 2020-02-29"), null);
assert.equal(formats.validateTomlCalendarDates("d = 2000-02-29"), null);
assert.equal(formats.validateTomlCalendarDates("d = 1900-02-29") !== null, true);
assert.equal(formats.validateTomlCalendarDates("d = 2020-04-31") !== null, true);
assert.equal(formats.validateTomlCalendarDates("d = 2020-13-01") !== null, true);
assert.equal(formats.validateTomlCalendarDates('s = "2020-02-30"'), null);
assert.equal(formats.validateTomlCalendarDates("# d = 2020-02-30"), null);
assert.equal(formats.validateTomlCalendarDates('s = """\n2020-02-30\n"""'), null);
assert.equal(formats.validateTomlCalendarDates("d = [2020-02-30]") !== null, true);
assert.equal(formats.validateTomlCalendarDates("d = 1979-05-27T07:32:00Z"), null);
assert.equal(formats.validateTomlCalendarDates("2020-02-30 = 1"), null);
// A date followed by = is a bare key, even after a comma inside an inline table.
assert.equal(formats.validateTomlCalendarDates("a = { first = 1, 2020-02-30 = 2 }"), null);
// Date-shaped table headers are bare keys, not value positions.
assert.equal(formats.validateTomlCalendarDates("[2020-02-30]\nx = 1"), null);
assert.equal(formats.validateTomlCalendarDates("[[2020-02-30]]\nx = 1"), null);
// Dates inside multiline arrays are value positions and get validated.
assert.equal(formats.validateTomlCalendarDates("d = [\n2020-02-30\n]")?.message, "Invalid calendar date 2020-02-30.");
assert.equal(formats.validateTomlCalendarDates("d = [\n2020-02-29\n]"), null);
assert.equal(formats.validateTomlCalendarDates("d = [1,\n2020-02-30]") !== null, true);
// Comments inside multiline arrays do not hide value position from the scan.
assert.equal(formats.validateTomlCalendarDates("d = [\n# comment\n2020-02-30\n]")?.message, "Invalid calendar date 2020-02-30.");
assert.equal(formats.validateTomlCalendarDates("d = [1, # note\n2020-02-30]") !== null, true);
assert.equal(formats.validateTomlCalendarDates("d = [\n# comment\n2020-02-29\n]"), null);
// A # inside a string is not a comment start; the date after it is still a value.
assert.equal(formats.validateTomlCalendarDates('d = ["#", 2020-02-30]')?.message, "Invalid calendar date 2020-02-30.");
assert.equal(formats.validateTomlCalendarDates("d = ['#', 2020-02-30]")?.message, "Invalid calendar date 2020-02-30.");
assert.equal(formats.validateTomlCalendarDates('d = ["a # b", "c"]\ne = 2020-02-30')?.position?.line, 2);
// Date-shaped prefixes of longer keys are keys, not values.
assert.equal(formats.validateTomlCalendarDates("a = { first = 1, 2020-02-30.foo = 2 }"), null);
assert.equal(formats.validateTomlCalendarDates("a = { first = 1, 2020-02-300 = 2 }"), null);
assert.equal(formats.validateTomlCalendarDates("d = 2020-02-30T10:00:00Z")?.message, "Invalid calendar date 2020-02-30.");
// Four or five closing quotes: the extra ones are string content, the scan resumes in code state.
assert.equal(formats.validateTomlCalendarDates('d = ["""abc"""", 2020-02-30]')?.message, "Invalid calendar date 2020-02-30.");
assert.equal(formats.validateTomlCalendarDates("d = ['''abc'''', 2020-02-30]")?.message, "Invalid calendar date 2020-02-30.");
assert.equal(formats.validateTomlCalendarDates('d = ["""abc""""", 2020-02-29]'), null);
assert.equal(formats.validateTomlCalendarDates('s = """a""" \n d = 2020-02-30')?.position?.line, 2);
// An escaped quote does not end the string, so date-like text inside stays text.
assert.equal(formats.validateTomlCalendarDates('s = "a\\" b = 2020-02-30 "'), null);
// A line-ending backslash in a multiline string keeps later positions exact.
const continuedPosition = formats.validateTomlCalendarDates("d = \"\"\"abc\\\ndef\"\"\"\nx = 2020-02-30")?.position;
assert.equal(continuedPosition?.line, 3);

assert.equal(formats.preferredExtension("toml"), "toml");
assert.equal(formats.preferredExtension("svg"), "svg");
assert.equal(formats.labelFor("toml"), "TOML");
assert.equal(formats.labelFor("svg"), "SVG");
assert.equal(formats.isRaw("toml"), false);
assert.equal(formats.isRaw("svg"), false);
assert.equal(formats.mimeFor("image.svg"), "image/svg+xml;charset=utf-8");
assert.equal(formats.mimeFor("config.toml"), "application/toml;charset=utf-8");
assert.ok(formats.formatIds.includes("toml"));
assert.ok(formats.formatIds.includes("svg"));

assert.equal(formats.detectFormat("sheet.csv", "a,b\n1,2"), "csv");
assert.equal(formats.detectFormat("page.htm", "<script>alert(1)</script>"), "html");
assert.equal(formats.isRaw("html"), true);

const xml = '<?xml version="1.0"?><root attr="&quot;">&amp;<![CDATA[<script>]]><!-- <?keep?> --><?keep value?></root>';
assert.equal(formats.xmlPreviewSource(xml), xml);
const externalXml = '<!DOCTYPE tv SYSTEM\n "xmltv.dtd"><tv/>';
const safeXml = formats.xmlPreviewSource(externalXml);
assert.equal(safeXml.length, externalXml.length);
assert.deepEqual(safeXml.split("\n").map((line) => line.length), externalXml.split("\n").map((line) => line.length));
assert.match(safeXml, /^<!DOCTYPE tv\s+><tv\/>$/);
assert.equal(formats.xmlPreviewSource("<!DOCTYPE tv><tv/>"), "<!DOCTYPE tv><tv/>");
assert.equal(formats.xmlDoctypeMatchesRoot({ doctype: { name: "tv" }, documentElement: { nodeName: "rss" } }), false);
assert.equal(formats.xmlDoctypeMatchesRoot({ doctype: { name: "tv" }, documentElement: { nodeName: "tv" } }), true);
assert.equal(formats.xmlDoctypeMatchesRoot({ documentElement: { nodeName: "rss" } }), true);
assert.equal(formats.xmlPreviewSource('<!-- <!DOCTYPE root> --><root/>'), '<!-- <!DOCTYPE root> --><root/>');
assert.throws(() => formats.xmlPreviewSource('<!DOCTYPE root [<!ENTITY unsafe "data">]><root>&unsafe;</root>'), /DTD subsets/);

assert.throws(() => formats.xmlPreviewSource('<!DOCTYPE root><!-- x --><!DOCTYPE root [<!ENTITY unsafe "data">]><root/>'), /Duplicate XML DOCTYPE/);

assert.throws(() => formats.xmlPreviewSource('\ufeff<!DOCTYPE root [<!ENTITY unsafe "data">]><root/>'), /DTD subsets/);
assert.throws(() => formats.xmlPreviewSource("x".repeat(2 * 1024 * 1024 + 1)), /parsing limit/);

for (const invalid of ["\u0000", "\u0001", "\ud800", "\ufffe", "\uffff"]) {
  assert.throws(() => formats.xmlPreviewSource('<!DOCTYPE root SYSTEM "bad' + invalid + '.dtd"><root/>'), /Invalid XML character/);
}
console.log("Doc Bench document format tests passed.");
