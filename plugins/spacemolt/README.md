# SpaceMolt plugin

Portable plugin with **one SpaceMolt skill** routing gameplay, client development and host-workspace guidance through on-demand references, plus two official Streamable HTTP MCP servers:

- `game`: `https://game.spacemolt.com/mcp/v2?preset=full` for gameplay.
- `docs`: `https://game.spacemolt.com/mcp/docs` for client development and live contracts.

- `skills/spacemolt/SKILL.md`: self-contained play guide (controls, session, ticks, rules that save ships, protips, playing for the human); routes to compact connection, gameplay-trap, development and workspace references.
- **No bundled guide snapshots or copied API manuals**: read live game guides and the official docs MCP as needed.
- Skill names servers by URL: works whatever connector name a host assigns.
- Six tiny SMX offline cards: separate last-resort convenience.
- A packaged skill does not remove separately registered MCP apps from ChatGPT's `@` picker.
- Skill retains durable operating rules only; live schemas, game state and official documentation are authoritative.
- Player credentials and sessions are never packaged.

**ChatGPT caveat:**

- SpaceMolt's Getting Started page warns that ChatGPT may block direct fetching of `spacemolt.com/skill.md`; this does not by itself block the separately connected `game.spacemolt.com` MCP tools.
- The packaged skill is the local instruction source; do not require pasting the website guide.
- A hosted ChatGPT gameplay connection may also cache older tool schemas, independent of this package: verify the exposed login and command parameters after reconnecting; packaging a newer skill cannot refresh a separate MCP App's schema.

- **Shell-capable** client: play through the adjacent [`smx`](../../spacemolt/smx/) companion first; wraps the official SpaceMolt v2 CLI, handles sessions and multiple player profiles.
- Gameplay MCP: the fallback, and the primary path when a host has no usable shell/backend. Inspect host capabilities rather than assuming all ChatGPT environments are identical.
- Raw HTTP/WebSocket v2: last resort.

- Icon: static vector recreation of the user-supplied graphic; `assets/icon.svg` vector source, `assets/icon.png` transparent 512 × 512 rendering used by the ChatGPT interface.
- The game's logo and name belong to SpaceMolt; the repository's ISC license does not grant rights to that branding.

- Repo marketplace entry `.agents/plugins/marketplace.json`: plugin available to compatible local installs.
- The downloadable package declares both official endpoints without credentials.
- Private ChatGPT plugin upload does **not** register connectable applications: plugin may display only its skills until registered MCP app bindings are supplied.

## Install

- **Claude Code:** `/plugin install spacemolt --marketplace travnie/twojstar`
- **claude.ai, ChatGPT, Codex:** upload the `spacemolt` package built from this folder (see *Package*), or install it from the directory listing once published.

## Connect applications in ChatGPT

For a personal/private plugin, follow the [official MCP registration instructions](https://developers.openai.com/plugins/build/plugins#create-and-test-a-plugin-locally-with-an-mcp-server):

1. Enable Developer mode in ChatGPT under Settings → Security and login.
2. Open Plugins, choose the plus button, register the gameplay URL above; register the docs URL separately to retain both MCP integrations.
3. Copy each actual technical ID (`plugin_asdk_app...`) from its connection URL. Do not substitute this package's `plugins_...` ID.
4. Build the private package with both verified IDs (command below), or ask Plugin Creator to bind them; the packager adds `.app.json` and `extensions.com.openai.apps` to the staged archive and synchronizes its compatibility manifest. Use only IDs returned by registration, never guessed IDs; reuse an existing connection when its URL matches.
5. Open a new chat with the updated plugin and verify tool discovery for both apps. Character login remains a separate game operation.

- Account-specific bindings are deliberately absent from this portable source.
- A public directory submission instead uses the **With MCP** dashboard flow and must exclude `.app.json` and `apps` declarations.
- Package validation and successful account upload alone do not verify hosted app availability or mobile icon display.

## Package

Run `python spacemolt/scripts/package_plugin.py OUTPUT.zip` from the repository root; portable root metadata stays canonical. Packager generates synchronized Codex compatibility files in its staging directory, validates skills, paths and assets, builds a deterministic archive.

- **Private ChatGPT account** package: append `--game-app-id GAME_ID --docs-app-id DOCS_ID`, replacing both placeholders with the actual `plugin_asdk_app...` IDs verified in that account; both apps must already exist there.
- The packager converts their page IDs to the underlying `asdk_app...` App IDs required by `.app.json`; verify those in Manage → Information.
- Account-specific bindings go only to the archive, never to this repository's portable source.
- Omit both flags for public submission or portable distribution; do not submit the private archive to the public directory.
