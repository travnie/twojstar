# twojstar in Muse (Meta)

Muse (personal agent) has no plugin marketplace or Agent Plugins installer —
no equivalent of `claude plugin marketplace add travnie/twojstar`. The adapter
in `_shared/muse_adapter.py` unpacks the same canonical plugin sources into
Muse's pieces. No duplicated skills, MCP URLs or credentials; one source of
truth stays in this repo.

## Mapping

| Plugin piece | Muse target |
|---|---|
| `skills/*/SKILL.md` (+ references/assets) | `~/workspace/custom-skills/twojstar_<plugin>_<skill>/` with generated `skill.yaml` (`include_in_prompt: false`: searchable, zero per-conversation context cost) |
| `mcp.json` server enabled in adapter config | `~/workspace/custom-connectors/custom.twojstar-<plugin>-<server>/` (connector.yaml + CONNECTOR.md + MCP client helper) |
| `plugin.json`, `marketplace.json`, branding | No consumer; ignored |
| Hooks / commands | No equivalent (Muse hooks are polling detectors); e.g. `lean-context` does not port |

Only public/no-auth MCP servers auto-generate. Auth servers are refused until
their credential is registered through Muse's Secure Vault flow per server —
the adapter never writes secrets. Tool allowlists live in the adapter config;
add a tool name only after reviewing its schema, prefer read-only tools.

## Use

```sh
python plugins/_shared/muse_adapter.py --list    # registry inventory
python plugins/_shared/muse_adapter.py --write   # generate (defaults: all skills, no MCPs)
python plugins/_shared/muse_adapter.py --check   # SHA-256 drift vs canonical sources
python plugins/_shared/muse_adapter.py --write --config ~/muse-adapter.json
```

Config JSON: `repo`, `skills_root`, `connectors_root`,
`skills{plugins,exclude,include_in_prompt}`,
`mcps{enabled: {"<plugin>/<server>": {public: true, tools: [...]}}}`.

Generated directories carry `.twojstar-generated.json` (source + per-file
hashes). `--write` removes stale generated dirs and refuses to overwrite
hand-made ones; never edit generated output — change the canonical source or
the config and regenerate. After pulling twojstar updates, run `--check`,
then `--write` on drift.
