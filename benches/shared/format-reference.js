function installFormatReference(indexUrl, entries) {
  "use strict";

  function get(id) {
    return Object.hasOwn(entries, id) ? entries[id] : undefined;
  }

  function render(details, id) {
    if (details.dataset.format === id) return;
    details.dataset.format = id;
    const entry = get(id);
    details.hidden = !entry;
    if (!entry) return;

    details.querySelector("summary").textContent = "About " + entry.name;
    details.querySelector("[data-format-summary]").textContent = entry.summary;
    const guide = details.querySelector("[data-format-guide]");
    guide.href = indexUrl + id + "/";
    guide.textContent = entry.name + " guide";
    details.querySelector("[data-format-source]").href = entry.source;
  }

  window.benchFormatReference = { get, render };
}
