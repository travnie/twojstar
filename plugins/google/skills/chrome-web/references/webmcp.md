# WebMCP on websites

WebMCP exposes tools from an active document through `document.modelContext`.
Start with a user journey the site already supports. Pick the smallest set of
task-completing tools and reuse the site's existing validated action handlers.

- Use declarative `toolname` and `tooldescription` for standard forms. Use
  `registerTool()` for dynamic state or actions requiring explicit schemas.
- Verify API shape, browser versions, and origin-trial or flag requirements
  before implementation. Feature-detect in the target document and keep
  ordinary controls usable everywhere. Get project opt-in before relying on
  an experimental API.
- Validate inputs at execution. Keep the existing identity, permissions and
  confirmation flow. Distinguish tool discovery from authorization to act.
- Return compact results with durable IDs and the verified outcome. Use
  `outputSchema` only where supported and useful for downstream callers.
- Tie tool registration to the page or component lifecycle. Use `AbortSignal`
  where the target API supports it. Verify framework hooks against the
  project's installed version before using them.

## Verify the journey

1. Open a supported Chrome session with WebMCP enabled. Inspect the document's
   tools in the DevTools WebMCP panel or the current Chrome DevTools MCP
   debugging tools.
2. Invoke one valid and one invalid request. Check the visible page state,
   returned payload, and cleanup after navigation. Exercise cancellation or
   denied permission for write tools.
3. Repeat the normal user journey with WebMCP unavailable. Record Chrome
   version, origin, tool exercised and actual outcome.

[Chrome integration guide](https://developer.chrome.com/docs/ai/webmcp) ·
[DevTools verification](https://developer.chrome.com/docs/devtools/agents/webmcp-debugging) ·
[WebMCP specification](https://webmachinelearning.github.io/webmcp/)
