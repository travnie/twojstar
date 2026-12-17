"use strict";

(() => {
  const ownershipKey = Symbol.for("travny.benches.webmcp.owners");
  const existingOwners = globalThis[ownershipKey];
  const owners = existingOwners instanceof Map ? existingOwners : new Map();
  globalThis[ownershipKey] = owners;

  function createRegistrationLifecycle(context, label) {
    if (!context?.registerTool) return null;

    const previous = owners.get(label);
    if (previous && typeof previous.abort === "function") previous.abort();

    const lifecycle = new AbortController();
    owners.set(label, lifecycle);
    const warning = `${label} WebMCP registration failed`;

    const register = (tool) => {
      try {
        Promise.resolve(context.registerTool(tool, { signal: lifecycle.signal }))
          .catch((error) => console.warn(warning, error));
      } catch (error) {
        console.warn(warning, error);
      }
    };

    const cleanup = () => {
      lifecycle.abort();
      if (owners.get(label) === lifecycle) owners.delete(label);
    };

    window.addEventListener("pagehide", (event) => {
      if (!event.persisted) cleanup();
    }, { signal: lifecycle.signal });

    return Object.freeze({ register, cleanup });
  }

  globalThis.BenchWebMcp = Object.freeze({ createRegistrationLifecycle });
})();
