/* MCP over HTTP (Streamable HTTP): one POST per message. The answer is plain
   JSON, or an event stream when the request asks for progress or listens. */
import { LEGACY, MODERN } from "./agent_mcp_core.mjs";

export function httpMcp({ server, authorized, originAllowed, readJsonBody, json }) {
  const refuse = (res, status, id, code, message, data) => json(res, status, { jsonrpc: "2.0", id: id ?? null, error: { code, message, ...(data ? { data } : {}) } });
  return async function mcp(req, res) {
    if (!originAllowed(req)) return refuse(res, 403, null, -32600, "Origin not allowed");
    if (!authorized(req)) { res.setHeader("WWW-Authenticate", "Bearer"); return refuse(res, 401, null, -32600, "Bridge token required"); }
    if (req.method !== "POST") { res.setHeader("Allow", "POST"); return refuse(res, 405, null, -32600, "POST only"); }
    let message;
    try { message = await readJsonBody(req, 256 * 1024); } catch (error) { return refuse(res, 400, null, -32700, String(error.message || error)); }
    if (!message || Array.isArray(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string") return refuse(res, 400, message?.id, -32600, "One JSON-RPC message per request");
    if (message.id === undefined || message.id === null) { res.writeHead(202); return res.end(); } // over HTTP a client cancels by closing
    const header = (name) => req.headers[name], version = server.versionOf(message), named = message.params?.name ?? message.params?.uri ?? message.params?.taskId;
    const mismatch = (version !== undefined && header("mcp-protocol-version") !== version) || (header("mcp-method") !== undefined && header("mcp-method") !== message.method) ||
      (header("mcp-name") !== undefined && header("mcp-name") !== String(named));
    if (mismatch) return refuse(res, 400, message.id, -32020, "The MCP headers do not match the message");
    if (version === undefined && header("mcp-protocol-version") && ![MODERN, ...LEGACY].includes(header("mcp-protocol-version")))
      return refuse(res, 400, message.id, -32022, "Unsupported protocol version", { supported: [MODERN, ...LEGACY], requested: header("mcp-protocol-version") });
    const stop = new AbortController();
    res.once("close", () => { if (!res.writableEnded) stop.abort(); });
    const stream = /text\/event-stream/.test(String(header("accept") || "")) && (message.method === "subscriptions/listen" || message.params?._meta?.progressToken !== undefined);
    if (!stream) {
      if (message.method === "subscriptions/listen") return refuse(res, 406, message.id, -32600, "subscriptions/listen needs Accept: text/event-stream");
      const answer = await server.handle(message, { signal: stop.signal });
      if (res.destroyed) return;
      const code = answer.error?.code;
      return json(res, code === -32601 ? 404 : code === -32022 ? 400 : 200, answer);
    }
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", "X-Accel-Buffering": "no" });
    const event = (value) => { if (!res.destroyed) res.write("event: message\ndata: " + JSON.stringify(value) + "\n\n"); };
    const beat = setInterval(() => { if (!res.destroyed) res.write(": \n\n"); }, 15000);
    const answer = await server.handle(message, { signal: stop.signal, notify: (method, params) => event({ jsonrpc: "2.0", method, params }) });
    clearInterval(beat);
    if (res.destroyed) return;
    event(answer);
    res.end();
  };
}
