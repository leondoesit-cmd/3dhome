# ModelForge agent and adaptive tutor setup

Open **Settings → AI agent** or press the robot button in the top toolbar. The AI helper is separate from person-to-person Friends chat.

## Local model

1. Start Ollama with browser access enabled:

   ```sh
   OLLAMA_ORIGINS=http://localhost:8765 ollama serve
   ```

2. Pull a tool-capable model, for example `ollama pull qwen3:8b`.
3. Choose **Local model (Ollama)**, use `http://localhost:11434`, enter the model name, and press **Test connection**.

LM Studio and LocalAI work through **Custom OpenAI-compatible** when their server permits browser CORS.

## Production cloud

For durable customer accounts, private projects and persistent daily usage see
[Cloud operations](cloud.md). Use a dedicated cloud origin and database. The
legacy configuration below is an alternative for testing session-only access.

## Hosted customers and project access (legacy session mode)

Use a single Node relay behind HTTPS. Set `HOME3D_PUBLIC=1` on an internet-facing deployment. Set `HOME3D_AGENT_ACCOUNTS` in the server's secret environment to a JSON array. Setting this variable also enables hosted mode for a private staging relay. The two shared local tokens are disabled in hosted mode. With no accounts configured, the public relay denies both external MCP and server model access. The in-browser assistant still works.

### Configure customers

This example shows the shape of the secret. Replace each placeholder with a unique random value before starting the service.

```json
[
  { "id": "studio-a", "token": "<first random key>", "preview": true, "dailyRequests": 100 },
  { "id": "studio-b", "token": "<second random key>", "projects": ["doc-example"], "dailyRequests": 20 }
]
```

Generate each account key with a password manager or `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"` in a private terminal. Use 32–128 URL-safe letters, digits, underscores or hyphens. Never commit real values to the repository, Render blueprint or client configuration. Give each customer only their own key through a private channel. Change or remove a key and restart the relay to rotate access. A restart invalidates all open sessions.

- `projects` optionally restricts which `workspace.documentKey` values the account may connect. Get the key from the project file. An empty array allows none. Omitting it allows a customer to connect projects they already have open. Knowing a document key grants no access to another browser.
- `preview` defaults to false. Enabling it allows previews in editable projects. Viewer sessions are always read-only. Model changes still need user confirmation.
- `dailyRequests` defaults to zero. Configure `HOME3D_AGENT_BASE_URL`, `HOME3D_AGENT_MODEL` and the upstream `HOME3D_AGENT_API_KEY` to offer a server-managed model. The daily allowance covers upstream requests across all tabs and projects of one account. One conversation turn may make several requests. Failed upstream requests count. The limit resets at midnight UTC or when the process restarts. `HOME3D_AGENT_MAX_TOKENS` caps output per call. Use the provider's own spending limits for a monetary cap.

### Connect from a browser

1. Open the project, then **Settings → AI agent → Project access**. Check the project name and enter the customer key.
2. Leave external sharing off for in-app chat. To use Claude, Codex or another remote client, enable external MCP access and press **Connect project**.
3. For hosted chat, select **Server-managed model** and save. For remote MCP, copy the endpoint and temporary token to the client's bearer-token field. A CLI can use the temporary token as `HOME3D_AGENT_BRIDGE_TOKEN` and the HTTPS origin as `HOME3D_MCP_BRIDGE_URL`. Never give the account key to an MCP client.
4. Keep the tab open. Use **Disconnect** to revoke the session. Project or role changes, page unload and expiry end access. Each connection lasts up to one hour. An account can have twelve simultaneous connections.

Each connection has its own browser and MCP credentials, pending calls and cancellation queue, even when tabs share a project ID. Hosted agent settings and conversation state stay in tab memory. The remote tool set omits device-wide history, profiler, imported catalogues and tutor data. Programs use the same permissions as individual tools. The project remains in the open browser. This feature governs agent access and does not provide cloud project storage, separate operating-system profiles or a new sign-in system for the planner's underlying local files. Use separate browser profiles on shared computers.

The relay keeps live sessions and usage counters in memory. Run one instance for this setup. Independent replicas would need shared session routing and quota storage. The local CLI workflow below remains available on a separate ordinary local relay without the hosted variables.

## Local server-managed external model

Keep the upstream credential and endpoint on the relay host. Use a separate access token for browsers that may call the paid model:

```sh
HOME3D_AGENT_BASE_URL=https://api.openai.com/v1 \
HOME3D_AGENT_MODEL=gpt-5-mini \
HOME3D_AGENT_API_KEY=your-upstream-key \
HOME3D_AGENT_ACCESS_TOKEN=choose-a-browser-access-token \
npm start
```

Choose **Server-managed model** and put `HOME3D_AGENT_ACCESS_TOKEN` in the session key field. That token and custom-provider API keys live only in page memory and disappear on reload. Without an access token, the server-managed provider accepts only clients connecting from the relay machine. The relay uses a fixed model and endpoint, filters model-visible tools, rate-limits requests, caps request/response sizes, and never accepts a destination URL from the browser.

## Connect Codex, Claude, or another MCP client locally

ModelForge includes a standard stdio MCP adapter. It relays live read and preview calls to the open browser; it never exposes an execute tool. A proposed change appears in the AI dock and must be confirmed there.

1. Start the app with a bridge token:

   ```sh
   HOME3D_AGENT_BRIDGE_TOKEN=choose-a-bridge-token npm start
   ```

2. In **Settings → AI agent**, enter the same value under **External MCP bridge token**, enable the external bridge checkbox, and save.
3. Configure the external MCP client to run:

   ```sh
   env HOME3D_AGENT_BRIDGE_TOKEN=choose-a-bridge-token \
     HOME3D_MCP_BRIDGE_URL=http://127.0.0.1:8765 \
     node /absolute/path/to/3dhome/server/agent_mcp.mjs
   ```

On Windows, set `HOME3D_AGENT_BRIDGE_TOKEN` in the environment before launching the relay and your client. The page keeps its copy in memory. Re-enter it after a reload. Keep the value out of project files, shell command arguments and agent conversations.

### From Codex CLI, Claude Code or a terminal

Run from the repository root with Node 24+. These commands work offline, even without a configured MCP client.

```powershell
node tools/agent.mjs list
node tools/agent.mjs describe preview_model_command
node tools/agent.mjs check docs/agent_examples/inventory.js
```

With the relay and page connected, these commands use the existing authenticated HTTP MCP endpoint. `doctor` waits up to five seconds for the live planner. Check the returned workspace and active floor before preparing changes.

```powershell
node tools/agent.mjs doctor
node tools/agent.mjs run docs/agent_examples/inventory.js
'{"kind":"items","fields":["id","code","type","bounds"],"limit":10}' | node tools/agent.mjs call query_objects -
'return (await tools.get_plan_snapshot()).selection' | node tools/agent.mjs run -
```

`npm run --silent agent -- list` is equivalent to `node tools/agent.mjs list`. Use `call NAME [JSON]` for a single tool and `run FILE [JSON]` to pass a JSON object as the program's `args`. Use `-` for standard input or `@path.json` for a UTF-8 JSON file. `check` only parses the JavaScript. It never contacts the page or checks live IDs. The CLI writes JSON to stdout. Tool failures return a nonzero exit status with details in stdout, and input or connection failures report JSON on stderr.

### Compact MCP for programmatic use

To load five tools at startup, add `--compact` after the server path. For clients that accept a JSON stdio configuration, use the following shape and supply the token through the client's environment. Replace the path with your own absolute path.

```json
{
  "mcpServers": {
    "modelforge": {
      "command": "node",
      "args": ["C:/path/to/3dhome/server/agent_mcp.mjs", "--compact"]
    }
  }
}
```

Call `describe_tools({})` for the names available in a program. Request up to eight input schemas with `describe_tools({names:["query_objects","preview_model_command"]})`. Then call those tools inside `run_program`. You can also call `get_plan_snapshot`, `wait_for` and `manage_tasks` directly. Omit `--compact` to keep the full stdio tool list. HTTP always offers the full list.

The adapter exposes project summary, detailed context, object queries, capability search, history summary/object history/history comparison, catalog search, command listing, non-mutating command preview, and the tools below. All hosts share one list: `js/agent/tool_defs.js`.

For “make the kitchen 30 cm wider”, find its room ID with `query_objects({kind:"rooms"})` and call `preview_model_command({commandId:"room.resize",params:{roomKey:"1,5,6,7",deltaWidth:30}})`. Use `width` or `depth` for a clear size in cm, or signed `deltaWidth` and `deltaDepth` for changes. The optional `side` chooses the left, right, top or bottom wall. The preview reports outer walls and the old and new sizes of affected rooms. Confirm in the app to apply the edit in one Undo step.

On `RESIZE_HELD`, explain the blocker. Each entry in `offers` is a checked alternative. **Tell the user which side would move and every kept size that would change**, including its wall codes and old and new measurements. Get permission for one alternative before previewing it. The sizes stay kept. If there are no offers, stop.

```js
const { side, holds } = approvedOffer;
const holdUpdates = holds.map(({ kind, id, to }) => ({ kind, id, to }));
preview_model_command({ commandId: "room.resize", params: { ...request, side, holdUpdates } });
```

Copy exact values in cm, preserving signs and precision. Check `preview.holds` before in-app confirmation. On `PREVIEW_INVALIDATED`, repeat the original request without updates and ask again.

An MCP client that speaks HTTP needs no adapter process: use `http://127.0.0.1:8765/api/agent-mcp` with the header `Authorization: Bearer <bridge token>`.

Both transports serve MCP 2026-07-28 (`server/discover`, tasks, subscriptions) and the earlier versions that start with `initialize` (2024-11-05 to 2025-11-25). Resources: the project summary, the objects of a kind, the command map, the decision schema and labelled requests. Prompts: furnish a room, review the layout, do a request.

### Focused reads

`get_plan_snapshot({})` returns the current workspace, active floor, role, selection, counts and document version. Supply up to eight queries for related data from the same synchronous read. Each entry in `results` follows the order of `queries` and has the same shape as a `query_objects` reply.

```json
{
  "queries": [
    { "kind": "rooms", "fields": ["id", "name", "areaCm2", "wallIds"] },
    { "kind": "walls", "fields": ["id", "from", "to"] },
    { "kind": "openings", "fields": ["id", "type", "wallId"] }
  ]
}
```

Lengths are in cm. A room's ID is its current boundary wall key and can change after structural edits. Include `id` explicitly when projecting fields. Use the numeric ID for a furniture command, even if its display code is `F42`. The default page has up to 100 objects, with a maximum of 500. Pass `nextOffset` as the next `offset` until it is null. Re-read if the document version changes. [The inventory example](agent_examples/inventory.js) does this in one tool call.

### Programs

`run_program` runs a short JavaScript program in the page, so many reads cost one call and only the result comes back:

```js
const page = await tools.query_objects({ kind: "items", fields: ["id", "type"], limit: 500 });
if (!page.ok || page.truncated) throw new Error("Read the complete inventory first");
const chairs = page.objects.filter(o => o.type === "chair");
for (const chair of chairs) {
  const preview = await tools.preview_item_snap({ itemId: chair.id, face: "into-room" });
  if (!preview.ok) throw new Error(preview.reason);
}
return { chairs: chairs.length };
```

The program is interpreted (`js/agent/script_run.js`), never passed to `eval`: it reaches the tools, `args`, `console.log`, `sleep` and plain data helpers, and nothing of the page. Steps, time, tool calls and sizes are bounded.

When several agents share a page, use the returned `proposalId` in `wait_for({event:"proposal", proposalId})`. A later card can replace yours. Report success only after `outcome: "accepted"`. If a program returns `proposalFailure`, no card was shown. Throwing on a failed preview discards the pending group. Previously confirmed changes remain in place.

### Waiting and background work

`wait_for` returns when the user answers a proposal (`proposal`), the project changes (`document`, pass `since` so nothing is missed), the selection changes (`selection`), the project is quiet (`idle`) or a background program ends (`task`). `run_program` with `background: true` returns a `taskId`; `manage_tasks` lists, reads and cancels. Clients with the MCP tasks extension get a standard task instead; others can ask for progress notifications.

### Choosing a command

Real products: `search_products` finds what is in the catalogues the user imported (Interior > Product catalogues) by words, type, largest size and price; `preview_model_command` `item.place` with its `productId` places it at its real size; `get_shopping_list` answers with quantities, prices and shop pages. Buying is always left to the user.

`js/agent/command_map.js` holds one decision record per command of the app: when to choose it, what it needs, its effect and risk, whether the user must confirm, who runs it, and what to do for each refusal. `choose_command` answers a request (English or Hebrew) with `act`, `guide`, `ask`, `blocked` or `unclear`; `get_command_map` reads the records. `npm run dataset:commands` writes the map, the JSON Schema of a decision and labelled requests for training or testing a chooser model.

## Context, tutoring, and privacy

The compact always-on context includes workspace role, locale/units, active tool, selection, view/draft state, counts, warnings, tutorial progress, context budgets, local friction signals, and skill mastery. The model can request bounded details through read-only tools. Entity and history responses disclose total/returned counts instead of silently truncating.

Attention tracking stays in the browser and stores categories such as repeated opening misses, draft cancellations, undo loops, constraint warnings, and coarse pointer-search score—not pointer trails or prompt text. Proactive help can be disabled. Mastery is inferred from project evidence, updated from outcomes, and decays slowly with disuse. Expand **Context inspector** in the AI dock to see exactly what the tutor sees.

Conversation persistence is off by default. If enabled, only user/assistant chat messages are retained on this device. Proposal accept/reject outcomes are retained locally as a bounded feedback log.

## Safety model

Full relevant app context is enabled by default for the connected model: project entities and custom item data, floors and room metadata, active tool and selection, capability registry, history tree, tutorial/mastery progress, and recent in-app attention signals. API keys, bridge tokens, and unrelated browser or device data are never included in model context. Disable **Automatically send full relevant app context** in Settings → AI agent if a compact tool-driven context is preferred.

- Model and external MCP tools can read or preview; they cannot execute.
- The public `window.ModelForgeAgent` bridge exposes context, command metadata, and preview only.
- Confirmed operations run through the transaction layer, re-prepare normalized parameters, reject stale/changed previews, and respect viewer permissions.
- A visual ghost is disposed on reject, cancellation, or execution.
- Experimental WebMCP hosts are feature-detected on `document`, `navigator`, or `window`; read tools carry `readOnlyHint` annotations.

## Synthetic tutor data and evaluation

Generate 1,000 privacy-safe synthetic instruction examples:

```sh
npm run dataset:tutor
```

The output is `dataset/modelforge_tutor_sft.jsonl`. It covers opening prerequisites, wall-draft cancellation, undo/retry, room topology gaps, constraints, and catalog clarification. It contains no user telemetry. Run the deterministic policy evaluation with:

```sh
npm run eval:tutor
```
