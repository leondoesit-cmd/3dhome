import { sendAgentChat } from "./agent_transport.js";
import {
  projectAgentContext, planSnapshot, queryAgentObjects, searchAgentTools, getAgentHistorySummary,
  getAgentObjectHistory, compareAgentHistory, searchAgentCatalog, livePlacementScene, agentSelection, agentPieceNames,
} from "./agent_context.js";
import { plannerCommandManifest } from "./commands/index.js";
import { previewPlannerCommand } from "./interaction.js";
import { currentHistoryId } from "./history.js";
import { normalizeTutorDecision } from "./tutor/policy.js";
import { buildAgentSystemPrompt, operationsFromAssistantContent, structuredAssistantContent } from "./agent_prompt.js";
import { newPiecesFit } from "./interaction/placement_preview.js";
import { facingHelp, placementBatchFitsScene, resolvePlacementIntent } from "./placement_resolver.js";
import { AGENT_TOOLS, NOT_IN_PROGRAMS, PREVIEW_TOOLS, projectToolAllowed } from "./agent/tool_defs.js";
import { bindAgentWorkspace, agentSession, agentScope, onAgentScopeChange } from "./agent/session.js";
import { chooseCommand, listCommandMap } from "./agent/command_map.js";
import { createProgramRunner } from "./agent/programs.js";
import { live } from "./agent/live.js";
import { createBrowserChat } from "./agent/browser_turn.js";
import { S, canEditPlan } from "./state.js";
import { roomName } from "./geometry.js";
import { roomTypeOf } from "./room_types.js";

export { AGENT_TOOLS };

/* AI previews skip the work-set rule (layers.js aiCanMove): the owner exempted
   the AI, since every change it proposes is confirmed before it applies. */
const AI = Object.freeze({ ai: true });

function argsOf(call) {
  var raw = call && call.function && call.function.arguments;
  if (raw && typeof raw === "object") return raw;
  try { return JSON.parse(raw || "{}"); } catch (_) { return {}; }
}
function toolCalls(message) { return Array.isArray(message && message.tool_calls) ? message.tool_calls : []; }
function contentText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(function (part) { return part && part.text || ""; }).join("\n");
  return "";
}
function decisionOf(message) {
  var content = contentText(message && message.content), parsed = structuredAssistantContent(content);
  return normalizeTutorDecision(parsed, content);
}
function directMutationRequest(conversation) {
  var latest = (conversation || []).slice().reverse().find(function(entry) {
    return entry && entry.role === "user";
  });
  var text = String(latest && latest.content || "").trim();
  if (!text) return false;
  return /\b(move|snap|place|put|rotate|turn|align|draw|create|add|duplicate)\b/i.test(text) ||
    /\b(?:to|on) the (?:left|right|north|south|top|bottom) of\b|\b(?:against|beside|next to)\b/i.test(text) ||
    /(הזז|העבר|הצמד|מקם|שים|סובב|יישר|צור|הוסף|שכפל|מימין ל|משמאל ל|ליד|לקיר)/.test(text);
}
function latestUserText(conversation) {
  var latest = (conversation || []).slice().reverse().find(function(entry) {
    return entry && entry.role === "user";
  });
  return String(latest && latest.content || "").trim();
}
function initialMutationTools(conversation) {
  var text = latestUserText(conversation);
  var semantic = /\b(snap|against|beside|next to|to the (?:left|right) of|face|facing)\b/i.test(text) ||
    /(הצמד|ליד|מימין ל|משמאל ל|לקיר|פונה|סובב)/.test(text);
  var names = semantic ? ["preview_item_snap"] : ["preview_model_command"];
  return AGENT_TOOLS.filter(function(entry) { return names.includes(entry.function.name); });
}
function leanLocalContext(context) {
  var lean = Object.assign({}, context);
  delete lean.entities;
  delete lean.entityTruncation;
  delete lean.history;
  delete lean.historyTruncation;
  delete lean.capabilities;
  if (lean.workspace) lean.workspace = Object.assign({}, lean.workspace, {
    floors: (lean.workspace.floors || []).map(function(floor) {
      return { id: floor.id, name: floor.name, elevation: floor.elevation, height: floor.height };
    }),
  });
  if (lean.projectSettings) lean.projectSettings = {
    northAngle: lean.projectSettings.northAngle,
    activeLevel: lean.projectSettings.activeLevel,
    snapping: lean.projectSettings.snapping,
  };
  lean.dataAccess = "Use query_objects, history, catalog, and app-tool search tools for omitted detail.";
  return lean;
}
function boundedConversation(conversation, local) {
  var limit = local ? 10 : 24;
  return (conversation || []).slice(-limit).map(function(entry) {
    if (!entry || typeof entry !== "object") return entry;
    var copy = Object.assign({}, entry);
    if (typeof copy.content === "string") copy.content = copy.content.slice(-2400);
    return copy;
  });
}
function selectedPieceId() {
  var sel = agentSelection();
  return sel && sel.kind === "item" ? sel.id != null ? sel.id : (sel.ids || [])[0] : null;
}
function browserTurnState(progress) {
  var scene = Object.assign({}, livePlacementScene(), { openings: S.openings || [] }), meta = S.roomMeta || {};
  const selected = agentSelection();
  return { scene: scene, selection: selectedPieceId(), selectionKind: selected?.kind || null, onProgress: progress,
    selectedRoom: selected?.kind === "room" ? selected.id?.key ?? selected.id : null,
    rooms: scene.rooms.map(function (room) { return { key: room.key, name: roomName(room.key), type: roomTypeOf(meta[room.key]) }; }) };
}
function proposalSignature(proposal) {
  return String(proposal && proposal.commandId || "") + ":" + JSON.stringify(proposal && proposal.plan && proposal.plan.params || {});
}
function proposalTarget(proposal) {
  var params = proposal && proposal.plan && proposal.plan.params || {};
  if (params.itemId != null) return "item:" + params.itemId;
  if (params.wallId != null) return "wall:" + params.wallId + ":" + proposal.commandId;
  if (Array.isArray(params.sourceIds)) return "items:" + params.sourceIds.map(String).sort().join(",");
  return proposalSignature(proposal);
}
function batchProposal(proposals) {
  return {
    ok: true,
    commandId: "batch",
    commands: proposals,
    preview: { kind: "batch", previews: proposals.map(function(entry) { return entry.preview; }) },
  };
}
function choiceProposal(proposals) {
  var visible = proposals.slice(0, 4);
  return {
    ok: true,
    commandId: "choices",
    choices: visible,
    totalChoices: proposals.length,
    truncatedChoices: Math.max(0, proposals.length - visible.length),
    preview: { kind: "choice-carousel", previews: visible.map(function(entry) { return entry.preview; }) },
  };
}
function uniqueProposals(list) {
  var signatures = new Set();
  return list.filter(function (proposal) {
    var signature = proposalSignature(proposal);
    return !signatures.has(signature) && signatures.add(signature);
  });
}
function assembleProposal(unique) {
  if (!unique.length) return null;
  var byTarget = {}, order = [];
  unique.forEach(function (proposal) {
    var target = proposalTarget(proposal);
    if (!byTarget[target]) { byTarget[target] = []; order.push(target); }
    byTarget[target].push(proposal);
  });
  var useFacingCombos = order.some(function (target) {
    var poses = byTarget[target];
    return poses.length > 1 && poses.some(function (entry) {
      return entry.choiceLabelKey === "keep" || entry.choiceLabelKey === "face-room";
    });
  });
  if (useFacingCombos) {
    var keepCombo = [], faceCombo = [], hasFaceChoice = false;
    order.forEach(function (target) {
      var poses = byTarget[target];
      var keep = poses.find(function (entry) { return entry.choiceLabelKey === "keep"; })
        || poses.find(function (entry) { return entry.choiceLabelKey !== "face-room"; })
        || poses[0];
      var face = poses.find(function (entry) { return entry.choiceLabelKey === "face-room"; }) || keep;
      keepCombo.push(keep);
      faceCombo.push(face);
      if (proposalSignature(keep) !== proposalSignature(face)) hasFaceChoice = true;
    });
    if (hasFaceChoice) {
      var a = keepCombo.length === 1 ? keepCombo[0] : batchProposal(keepCombo);
      var b = faceCombo.length === 1 ? faceCombo[0] : batchProposal(faceCombo);
      a.choiceLabelKey = "keep";
      b.choiceLabelKey = "face-room";
      return choiceProposal([a, b]);
    }
  }
  if (unique.length === 1) return unique[0];
  if (order.length === 1) return choiceProposal(byTarget[order[0]]);
  return batchProposal(unique);
}
function validatedPlacementProposal(proposal) {
  if (!proposal) return null;
  if (Array.isArray(proposal.choices)) {
    var choices = proposal.choices.map(validatedPlacementProposal).filter(Boolean);
    if (!choices.length) return null;
    if (choices.length === 1) return choices[0];
    proposal.choices = choices;
    proposal.preview = { kind: "choice-carousel", previews: choices.map(function(entry) { return entry.preview; }) };
    return proposal;
  }
  var commands = Array.isArray(proposal.commands) ? proposal.commands : [proposal];
  var semantic = commands.filter(function(entry) {
    return entry && entry.commandId === "item.move" && entry.plan && entry.plan.params && entry.plan.params.placementGuard;
  }).map(function(entry) {
    var params = entry.plan.params;
    return { itemId: params.itemId, x: params.to.x, z: params.to.z,
      rot: params.rotationSpecified ? params.rotation : null };
  });
  if (semantic.length > 1 && !placementBatchFitsScene(livePlacementScene(), semantic)) return null;
  if (commands.length > 1 && !newPiecesFit(commands, livePlacementScene()).ok) return null;
  return proposal;
}
function previewMove(move, movingItemIds) {
  var params = { itemId: move.itemId, x: move.x, z: move.z, floorId: move.floorId };
  if (move.rotationSpecified) {
    params.rot = move.rot;
    params.rotationProvenance = move.rotationProvenance || "explicit";
  }
  if (move.holdWallId != null) params.holdWallId = move.holdWallId;
  if (move.placementGuard) params.placementGuard = move.placementGuard;
  var result = previewPlannerCommand("item.move", params, { ...AI, movingItemIds });
  if (result && result.ok && move.choiceLabelKey) result.choiceLabelKey = move.choiceLabelKey;
  return result;
}
function stuckMessage(result) {
  if (result.reason !== "NO_PLACEMENT_FIT") return "The app refused this step twice (" + (result.reason || result.code || "unknown reason") + "). Please change the request.";
  var things = (result.blockedBy || []).map(function (x) { return x.type; }).join(", "), sides = (result.facesThatFit || []).join(", ");
  return "It does not fit there" + (things ? ": in the way is " + things : "") + "." + (sides ? " Facing " + sides + " fits." : "");
}
function snapProposal(args, options) {
  var scene = livePlacementScene(), resolved = resolvePlacementIntent(args, scene, options);
  if (resolved && resolved.reason === "NO_PLACEMENT_FIT") return Object.assign(resolved, facingHelp(args, scene));
  if (!resolved || !resolved.ok) return resolved || { ok: false, reason: "INVALID_ITEM_POSITION" };
  var leaving = (resolved.moves || []).map(function (move) { return move.itemId; }).concat(options && (options.movingItemIds || options.ignoreItemIds) || []);
  var proposals = (resolved.moves || []).map(function (move) { return previewMove(move, leaving); }).filter(function(entry) { return entry && entry.ok; });
  if (!proposals.length) return { ok: false, reason: "INVALID_ITEM_POSITION" };
  var proposal = assembleProposal(proposals);
  if ((resolved.moves || []).some(function(move) { return move.hostWallId != null && move.holdWallId == null; })) {
    proposals.forEach(function(entry) { entry.warnings = ["CURVED_WALL_HOLD_UNSUPPORTED"]; });
    proposal.warnings = ["CURVED_WALL_HOLD_UNSUPPORTED"];
  }
  return proposal;
}
async function performanceTrace(args = {}) {
  var api = typeof window !== "undefined" && window.__mfTrace;
  if (!api) return { ok: false, reason: "PROFILER_UNAVAILABLE" };
  var op = ["start", "stop", "status", "dump"].includes(args.op) ? args.op : "status";
  var result = op === "dump" ? await api.dump({ top: args.top || 20 }) : await api[op]();
  return Object.assign({ ok: true, op: op }, result);
}
function chooseAppCommand(args) {
  var state = projectAgentContext({ compact: true, includeAttention: false, includeTutorial: false });
  return chooseCommand(args.request, { state: state, pieces: agentPieceNames(!!agentSession()), params: args.params, limit: args.limit });
}
/* A program sees every tool except the ones that start programs. Its previews
   are collected and shown as one card. */
bindAgentWorkspace(() => ({ ...S.workspace, role: canEditPlan() ? S.workspace?.role : "viewer" }));
onAgentScopeChange(() => live.reset());
var programs = createProgramRunner({
  current() { const started = agentScope(); return () => started === agentScope(); },
  live: live, assemble: function (list) { return validatedPlacementProposal(assembleProposal(uniqueProposals(list))); },
  tools: Object.fromEntries(AGENT_TOOLS.map(function (entry) { return entry.function.name; }).filter(function (name) { return !NOT_IN_PROGRAMS.has(name); })
    .map(function (name) { return [name, function (args, call) { return executeAgentTool(name, args, {}, call); }]; })),
  isPreview: function (name) { return PREVIEW_TOOLS.has(name); },
});
live.connect({
  documentVersion: currentHistoryId, selection: agentSelection,
  show: function (proposal) { window.dispatchEvent(new CustomEvent("agent-external-proposal", { detail: proposal })); },
});
/* What an outside agent calls (the relay bridge and WebMCP): a preview is shown
   to the user and carries the proposalId that wait_for takes. */
export function executeExternalTool(name, args, call = {}) {
  const started = agentScope();
  function finish(result) {
    if (started !== agentScope() || call.signal?.aborted) return { ok: false, reason: "SESSION_ENDED" };
    if (PREVIEW_TOOLS.has(name) && result && result.ok) live.show(result);
    return result;
  }
  const value = executeAgentTool(name, args || {}, {}, call);
  return value?.then ? value.then(finish) : finish(value);
}
export function executeAgentTool(name, args = {}, contextOptions = {}, call = {}) {
  const session = agentSession();
  if (session && !projectToolAllowed(name, session.preview)) return { ok: false, reason: "TOOL_UNAVAILABLE" };
  if (session && name === "get_project_summary") return planSnapshot();
  if (name === "get_plan_snapshot") return planSnapshot(args);
  if (name === "get_project_summary") return projectAgentContext(Object.assign({}, contextOptions, { compact: true }));
  if (name === "get_app_context") return projectAgentContext(Object.assign({}, contextOptions, args || {}, { compact: false }));
  if (name === "query_objects") return queryAgentObjects(args);
  if (name === "search_app_tools") return searchAgentTools(args);
  if (name === "get_history_summary") return getAgentHistorySummary(args);
  if (name === "get_object_history") return getAgentObjectHistory(args);
  if (name === "compare_history_nodes") return compareAgentHistory(args);
  if (name === "search_catalog") return searchAgentCatalog(args, !!session);
  if (name === "search_products") return import("./catalog/app_preset.js").then(function (m) { return m.searchCatalogProducts(args); });
  if (name === "get_shopping_list") return Promise.all([import("./catalog/app_preset.js"), import("./catalog/plan_products.js")]).then(function (m) { return m[0].agentShoppingList(m[1].planStoreys()); });
  if (name === "list_model_commands") return plannerCommandManifest();
  if (name === "preview_model_command") return previewPlannerCommand(args.commandId, args.params, { ...AI, movingItemIds: call.movingItemIds });
  if (name === "preview_item_snap") return snapProposal(args, { movingItemIds: call.movingItemIds });
  if (name === "choose_command") return chooseAppCommand(args);
  if (name === "get_command_map") return listCommandMap(Object.assign({}, args, { state: projectAgentContext({ compact: true, includeAttention: false, includeTutorial: false }) }));
  // asynchronous: callers await them (a plain value awaits as itself)
  if (name === "wait_for") return live.waitFor(args, call.signal);
  if (name === "manage_tasks") return live.manage(args);
  if (name === "run_program") return programs.run(args, call.signal);
  if (name === "get_performance_trace") return performanceTrace(args);
  return null;
}

export async function runAgentTurn(config, conversation, options = {}) {
  const started = agentScope(), session = agentSession();
  function ensureCurrent() {
    if (started !== agentScope() || options.signal?.aborted) throw new DOMException("Session ended", "AbortError");
  }
  var contextOptions = {
    includeEntities: config.includeEntities, includeHistory: config.includeHistory,
    includeTutorial: config.includeTutorial, includeAttention: config.includeAttention,
  };
  if (session) Object.assign(contextOptions, { includeAttention: false, includeTutorial: false, includeHistory: false });
  var context = projectAgentContext(Object.assign({}, contextOptions, config.fullContext === false ? {
    compact: true,
  } : {
    compact: false, entityLimit: 80, historyLimit: 20, capabilityDetail: false,
  }));
  var localModel = config.provider === "lmstudio" || config.provider === "ollama";
  if (localModel) context = leanLocalContext(context);
  var system = { role: "system", content: buildAgentSystemPrompt(context) };
  var messages = [system].concat(boundedConversation(conversation, localModel));
  var successfulProposals = [], previewFailures = [], finalMessage = null, loopLimited = true, refused = new Map(), stuck = null;
  var metrics = { inputTokens: 0, outputTokens: 0, generationMs: 0, timeToFirstTokenMs: null };
  var gemini = config.provider === "gemini" || /generativelanguage\.googleapis\.com/i.test(config.endpoint || "");
  var forceMutationTool = config.provider !== "ollama" && directMutationRequest(conversation);
  function progress(detail) {
    if (typeof options.onProgress === "function") options.onProgress(detail);
  }
  var chat = config.provider === "browser" ? createBrowserChat(browserTurnState(progress)) : sendAgentChat;
  for (var round = 0; round < 6 && !stuck; round++) {
    ensureCurrent();
    var forceThisRound = (!session || session.preview) && forceMutationTool && round < 3 && !successfulProposals.length;
    var chatOptions = Object.assign({}, options, {
      toolChoice: forceThisRound ? "required" : "auto",
    });
    var roundTools = forceThisRound ? initialMutationTools(conversation)
      : localModel ? AGENT_TOOLS.filter(function (entry) { return !entry.advanced; }) : AGENT_TOOLS;
    if (session) roundTools = roundTools.filter((entry) => projectToolAllowed(entry.function.name, session.preview));
    var response = await chat(config, messages, roundTools.map(function (entry) {
      return { type: entry.type, function: entry.function };
    }), chatOptions);
    ensureCurrent();
    if (response.metrics) {
      metrics.inputTokens += response.metrics.inputTokens || 0;
      metrics.outputTokens += response.metrics.outputTokens || 0;
      metrics.generationMs += response.metrics.generationMs || 0;
      if (metrics.timeToFirstTokenMs == null && response.metrics.timeToFirstTokenMs != null)
        metrics.timeToFirstTokenMs = response.metrics.timeToFirstTokenMs;
    }
    var message = response.message || { role: "assistant", content: "" };
    messages.push(message);
    var calls = toolCalls(message);
    if (!calls.length) { finalMessage = message; loopLimited = false; break; }
    var roundProposals = [], roundFailures = [], hadPreviewCall = false;
    var jointSnapTargets = calls.filter(function(call) {
      return call && call.function && call.function.name === "preview_item_snap";
    }).map(function(call) { return argsOf(call).itemId; }).filter(function(id) { return id != null; });
    var jointMoves = calls.map(argsOf).filter(function (args) { return args && args.commandId === "item.move" && args.params; })
      .map(function (args) { return args.params.itemId; }).concat(jointSnapTargets);
    for (var i = 0; i < calls.length; i++) {
      ensureCurrent();
      var call = calls[i], name = call.function && call.function.name, args = argsOf(call), result;
      progress({ phase: "tool", current: i + 1, total: calls.length, name: name || "tool" });
      if (session && !projectToolAllowed(name, session.preview)) {
        result = { ok: false, reason: "TOOL_UNAVAILABLE" };
      } else if (name === "preview_model_command") {
        hadPreviewCall = true;
        result = previewPlannerCommand(args.commandId, args.params, { ...AI, movingItemIds: jointMoves });
        if (result.ok) roundProposals.push({ callId: call.id || "preview-" + round + "-" + i, proposal: result });
        else roundFailures.push({ callId: call.id || "preview-" + round + "-" + i,
          name: name, reason: result.reason || "PREVIEW_FAILED" });
      } else if (name === "preview_item_snap") {
        hadPreviewCall = true;
        result = snapProposal(args, { ignoreItemIds: jointSnapTargets.filter(function(id) {
          return String(id) !== String(args.itemId);
        }), movingItemIds: jointMoves });
        if (result && result.ok) {
          var entries = Array.isArray(result.choices) ? result.choices
            : Array.isArray(result.commands) ? result.commands : [result];
          entries.forEach(function(proposal, index) {
            roundProposals.push({ callId: (call.id || "snap") + "-" + index, proposal: proposal });
          });
        } else roundFailures.push({ callId: call.id || "snap-" + round + "-" + i,
          name: name, reason: result && result.reason || "PREVIEW_FAILED" });
      } else if (name === "run_program") {
        var ran = await programs.runInTurn(args, options.signal);
        result = ran.result;
        if (ran.proposals.length) hadPreviewCall = true;
        ran.proposals.forEach(function (proposal, index) {
          roundProposals.push({ callId: (call.id || "program") + "-" + index, proposal: proposal });
        });
      } else {
        // the chat is waiting: a wait inside a turn stays short
        if (name === "wait_for") args = Object.assign({}, args, { timeoutMs: Math.min(Number(args.timeoutMs) || 10000, 20000) });
        var read = await executeAgentTool(name, args, contextOptions, { signal: options.signal });
        result = read != null ? read : { ok: false, reason: "UNKNOWN_TOOL" };
      }
      // the same call refused twice gets the same answer a third time: stop and say why
      if (result && result.ok === false && /^preview_/.test(name)) {
        var asked = name + JSON.stringify(args), times = (refused.get(asked) || 0) + 1;
        refused.set(asked, times);
        if (times > 1) stuck = { name: name, result: result };
      }
      messages.push({
        role: "tool", tool_call_id: call.id || name + "-" + round + "-" + i,
        name: name, content: JSON.stringify(result),
      });
    }
    /* A later preview round is a correction, not an additional alternative to
       stale earlier coordinates. Models that retry a failed batch must reissue
       the complete intended set in that round. */
    if (hadPreviewCall) {
      successfulProposals = roundProposals;
      previewFailures = roundFailures;
      if (roundProposals.length) {
        finalMessage = { role: "assistant", content: "" };
        loopLimited = false;
        break;
      }
    }
  }
  if (stuck && loopLimited) finalMessage = { role: "assistant", content: JSON.stringify({
    mode: "answer", message: stuckMessage(stuck.result),
    evidence: [{ type: "tool-refused", detail: stuck.name + ": " + (stuck.result.reason || stuck.result.code || "REFUSED") }], confidence: 0,
  }) };
  else if (loopLimited) finalMessage = { role: "assistant", content: JSON.stringify({
    mode: "answer", message: "I could not finish the tool workflow safely. Please narrow the request and try again.",
    evidence: [{ type: "tool-loop-limit", detail: "The model exceeded six tool rounds." }], confidence: 0,
  }) };
  ensureCurrent();
  if ((!session || session.preview) && !successfulProposals.length && finalMessage) {
    var ops = operationsFromAssistantContent(contentText(finalMessage && finalMessage.content));
    var movedOps = ops.filter(function (op) { return op.commandId === "item.move" && op.params; }).map(function (op) { return op.params.itemId; });
    ops.forEach(function (op, index) {
      var recovered = previewPlannerCommand(op.commandId, op.params, { ...AI, movingItemIds: movedOps });
      if (recovered && recovered.ok)
        successfulProposals.push({ callId: "recovered-" + index, proposal: recovered });
      else previewFailures.push({ callId: "recovered-" + index, name: op.commandId, reason: recovered && recovered.reason || "PREVIEW_FAILED" });
    });
  }
  progress({ phase: "preview" });
  var unique = uniqueProposals(successfulProposals.map(function (entry) { return entry.proposal; }));
  var decision = decisionOf(finalMessage);
  var assembledProposal = assembleProposal(unique);
  var proposal = validatedPlacementProposal(assembledProposal);
  var proposalFailure = assembledProposal && !proposal
    ? { reason: "JOINT_PLACEMENT_CONFLICT" } : null;
  if (proposal) {
    var warnings = Array.from(new Set(unique.flatMap(function(entry) { return entry.warnings || []; })));
    if (warnings.length) proposal.warnings = warnings;
  }
  if (proposal && previewFailures.length) {
    proposal.incomplete = true;
    proposal.failures = previewFailures.slice();
  }
  /* A successfully prepared command has already been resolved and validated
     against the live document. Model confidence must not hide that concrete
     ghost: trusted UI confirmation is the user's final judgement. */
  metrics.tokensPerSecond = metrics.outputTokens && metrics.generationMs
    ? metrics.outputTokens / (metrics.generationMs / 1000) : null;
  progress(Object.assign({ phase: "complete" }, metrics));
  return { message: finalMessage, decision: decision, proposal: proposal,
    proposalFailure: proposalFailure, metrics: metrics };
}

function webMcpHost() {
  if (typeof document !== "undefined" && document.modelContext) return document.modelContext;
  if (typeof navigator !== "undefined" && navigator.modelContext) return navigator.modelContext;
  if (typeof window !== "undefined" && window.modelContext) return window.modelContext;
  return null;
}

export function installAgentBridge() {
  var api = Object.freeze({ context: projectAgentContext, commands: plannerCommandManifest,
    preview: function (commandId, params) { return previewPlannerCommand(commandId, params, AI); } });
  window.ModelForgeAgent = api;
  var host = webMcpHost();
  if (host && typeof host.registerTool === "function") {
    AGENT_TOOLS.forEach(function (entry) {
      var name = "modelforge_" + entry.function.name.replace(/^get_(?:app_)?/, "");
      var definition = {
        name: name, description: entry.function.description, inputSchema: entry.function.parameters,
        annotations: { readOnlyHint: entry.readOnly, destructiveHint: false, idempotentHint: true },
      };
      try {
        var execute = async function (args) {
          return executeExternalTool(entry.function.name, args);
        };
        /* Current WebMCP hosts read execute from the registration object;
           the second argument keeps older adapters and our embeddable bridge
           compatible during the transition. */
        host.registerTool(Object.assign({}, definition, { execute: execute }), execute);
      } catch (error) {
        window.dispatchEvent(new CustomEvent("agent-webmcp-error", { detail: { name: name, message: String(error && error.message || error) } }));
      }
    });
  }
  return api;
}
