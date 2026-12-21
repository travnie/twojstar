# OpenAI MCP Extensions

Keep the portable MCP App usable in its target hosts. Add host-specific
features from the current [platform matrix](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#platform-support)
and verify the negotiated capabilities in each target. MCP server and app view
negotiate separately.

| Workflow | Reference pattern |
|---|---|
| Sidebar or thread view | Register global or thread entrypoints on existing view tools |
| App-relative navigation | Read the initial `hostContext["openai/deepLink"]`. Handle `openai/notifications/navigate` on Desktop/web and host-context updates on mobile |
| Open an ordinary website link in an app | Desktop local threads can use a `deepLink` entrypoint. Validate the incoming URL and match an owned domain |
| Open a file in a custom viewer | Desktop file entrypoint. Treat incoming `resourceUri` as opaque and handle the user's file-sharing decision |
| Find resources in the composer | Advertise `openai/mentions`. Make search read-only and return MCP resource links users can resolve |
| Collect visual selections | Use extended forms only on supporting hosts. Keep a plain form or tool fallback |

[Bits & Bolts](https://github.com/openai/mcp-extensions/tree/main/plugins/bits-and-bolts)
demonstrates all of these surfaces. Reuse its integration patterns with the
product's existing handlers and permissions.

## SDK 0.3 migration

- MCP 2026-07-28+ forms use `requestFormInput` in TypeScript or
  `request_form_input` in Python. Require both the core and OpenAI form
  capabilities and keep legacy helpers for older protocol paths.
- Use `x-openai-thumbnail` for form options and resource pickers for file
  selection. Update mention search handlers to return resource links only.
- Update navigation listeners. Deduplicate paths during compatibility with
  clients still emitting host-context updates on Desktop/web.
- Check the SDK's peer dependencies. Audit older use of quick actions,
  `preferredModelDisplayMode`, and `pip`, removed in the 0.3 SDK.

## WebMCP and annotation feedback

- Expanded MCP Apps can expose view tools through `document.modelContext` on
  supported Desktop hosts. Verify tool visibility in the expanded view and
  keep portable MCP tools for workflows expected to run on mobile or web.
- Browser annotation feedback attaches selected elements or text to chat.
  MCP Apps support basic annotations on Desktop. Custom controls, custom
  surfaces and advanced mode belong to the separate top-level Browser
  Annotation API. Feature-detect `document.oai.annotation` for that surface.
- Keep tool security annotations independent of visual feedback. Keep
  state identifiers stable across annotations, navigation and refreshes.

[Spec and compatibility matrix](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md) ·
[Changelog](https://github.com/openai/mcp-extensions/blob/main/CHANGELOG.md#030) ·
[Browser Annotation API](https://learn.chatgpt.com/docs/annotations-extensibility)
