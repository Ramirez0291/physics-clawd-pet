// pi 联动扩展：pi 没有 Claude Code 那样的 shell hooks，全局扩展靠
// `<agent_dir>/extensions/*.ts` 自动发现；桌宠只改同目录的 clawd-pet.json。
// 每个事件都走一次本机短连接，不转发 prompt、工具参数或工具结果，也不保持后台连接。
// 不发送 PermissionRequest：pi 的扩展事件没有可同步返回审批决定的权限钩子，
// 强行等待气泡既无法批准也无法阻止工具，只会让联动语义失真。

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { connect } from "node:net";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";

type Mode = "tui" | "rpc" | "json" | "print";
type Config = {
  enabled: boolean; host: string; port: number; tokenFile: string;
  includeToolArgs: boolean; modes: Mode[];
};
type Payload = Record<string, unknown> & { event: string };
type Item = { payload: Payload; config: Config; droppable: boolean };
type Queue = { items: Item[]; running: boolean; waiters: Set<() => void> };

// Rust 侧也用 PI_CODING_AGENT_DIR 定位配置，避免 --agent-dir / 自定义目录时两边读不到一起。
const CONFIG_FILE = join(process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent"), "clawd-pet.json");
const DEFAULT_CONFIG: Config = {
  enabled: true,
  host: "127.0.0.1",
  port: 47326,
  tokenFile: join(homedir(), "AppData", "Roaming", "com.physicsclawdpet.desktop", "claude-bridge.json"),
  includeToolArgs: false,
  modes: ["tui", "rpc"],
};
const queues = new Map<string, Queue>();
const fallbackId = `process-${process.pid}-${Math.random().toString(36).slice(2)}`;
let active = 0;
let blockedUntil = 0;
let tokenCache: { file: string; mtimeMs: number; token: string } | undefined;

function oneLine(value: string, max: number): string {
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}
function safeSummary(value: string): string {
  const redacted = value
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[redacted]")
    .replace(/\b(token|api[_-]?key|apikey|authorization|password|secret)(\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, "$1$2[redacted]");
  return oneLine(redacted, 160);
}
function textContent(content: unknown, max: number): string {
  if (!Array.isArray(content)) return "";
  const text = content.flatMap((block) => {
    if (!block || typeof block !== "object") return [];
    const part = block as { type?: unknown; text?: unknown };
    return part.type === "text" && typeof part.text === "string" ? [part.text] : [];
  }).join("\n");
  return oneLine(text, max);
}
function toolArg(args: unknown): string | undefined {
  if (!args || typeof args !== "object") return undefined;
  const record = args as Record<string, unknown>;
  for (const key of ["command", "cmd", "path", "file_path", "url", "query", "pattern", "description", "prompt"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return safeSummary(value);
  }
  return undefined;
}
async function loadConfig(): Promise<Config> {
  try {
    const raw = JSON.parse(await readFile(CONFIG_FILE, "utf8")) as Partial<Config>;
    const modes = Array.isArray(raw.modes)
      ? raw.modes.filter((mode): mode is Mode => ["tui", "rpc", "json", "print"].includes(mode))
      : DEFAULT_CONFIG.modes;
    return {
      enabled: typeof raw.enabled === "boolean" ? raw.enabled : DEFAULT_CONFIG.enabled,
      host: ["127.0.0.1", "::1", "localhost"].includes(raw.host ?? "") ? raw.host! : DEFAULT_CONFIG.host,
      port: Number.isInteger(raw.port) && raw.port! > 0 && raw.port! <= 65535 ? raw.port! : DEFAULT_CONFIG.port,
      tokenFile: typeof raw.tokenFile === "string" && raw.tokenFile ? raw.tokenFile : DEFAULT_CONFIG.tokenFile,
      includeToolArgs: typeof raw.includeToolArgs === "boolean" ? raw.includeToolArgs : DEFAULT_CONFIG.includeToolArgs,
      modes,
    };
  } catch { return { ...DEFAULT_CONFIG, modes: [...DEFAULT_CONFIG.modes] }; }
}
async function tokenFor(file: string): Promise<string> {
  const info = await stat(file);
  if (tokenCache?.file === file && tokenCache.mtimeMs === info.mtimeMs) return tokenCache.token;
  const parsed = JSON.parse(await readFile(file, "utf8")) as { token?: unknown };
  if (typeof parsed.token !== "string" || !parsed.token) throw new Error("Invalid token file");
  tokenCache = { file, mtimeMs: info.mtimeMs, token: parsed.token };
  return parsed.token;
}
async function sendLine(item: Item): Promise<void> {
  if (Date.now() < blockedUntil) return;
  const token = await tokenFor(item.config.tokenFile);
  await new Promise<void>((resolve) => {
    const socket = connect({ host: item.config.host, port: item.config.port });
    socket.unref();
    let buffer = "";
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (!ok) blockedUntil = Date.now() + 5000;
      socket.destroy();
      resolve();
    };
    const timer = setTimeout(() => finish(false), 3000);
    timer.unref();
    socket.on("connect", () => socket.write(`${JSON.stringify({ ...item.payload, token })}\n`));
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      if (buffer.includes("\n")) finish(true);
      else if (buffer.length > 8192) finish(false);
    });
    socket.on("error", () => finish(false));
    socket.on("end", () => finish(false));
  });
}
function pump(): void {
  for (const [sessionId, queue] of queues) {
    if (active >= 8) return;
    if (queue.running || queue.items.length === 0) continue;
    const item = queue.items.shift()!;
    queue.running = true;
    active++;
    void sendLine(item).catch(() => {}).finally(() => {
      queue.running = false;
      active--;
      if (queue.items.length === 0) {
        queues.delete(sessionId);
        for (const resolve of queue.waiters) resolve();
      }
      pump();
    });
  }
}
function enqueue(sessionId: string, item: Item): void {
  const queue = queues.get(sessionId) ?? { items: [], running: false, waiters: new Set() };
  queues.set(sessionId, queue);
  if (queue.items.length >= 64) {
    if (item.droppable) return;
    const index = queue.items.findIndex((queued) => queued.droppable);
    if (index < 0) return;
    queue.items.splice(index, 1);
  }
  queue.items.push(item);
  pump();
}
async function flush(sessionId: string): Promise<void> {
  const queue = queues.get(sessionId);
  if (!queue) return;
  let wake!: () => void;
  const drained = new Promise<void>((resolve) => { wake = resolve; queue.waiters.add(resolve); });
  const timer = setTimeout(() => wake(), 3000);
  timer.unref();
  await drained;
  clearTimeout(timer);
  queue.waiters.delete(wake);
}

export default function clawdPet(pi: ExtensionAPI) {
  let config = DEFAULT_CONFIG;
  let sessionId = fallbackId;
  let last = "";
  let terminalError: string | undefined;
  let terminalSent = false;

  function emit(ctx: ExtensionContext, event: string, extra: Record<string, unknown> = {}, droppable = false): void {
    try {
      if (!config.enabled || !config.modes.includes(ctx.mode)) return;
      enqueue(sessionId, {
        payload: {
          provider: "pi", t: Date.now(), event, session_id: `pi:${sessionId}`,
          cwd: ctx.cwd, ancestors: [process.pid, process.ppid], ...extra,
        },
        config: { ...config, modes: [...config.modes] }, droppable,
      });
    } catch { /* 桥接异常绝不上抛给 pi，不能影响编码助手本身。 */ }
  }

  pi.on("session_start", async (_event, ctx) => {
    config = await loadConfig();
    try { sessionId = ctx.sessionManager.getSessionId(); } catch { sessionId = fallbackId; }
    last = ""; terminalError = undefined; terminalSent = false;
    emit(ctx, "SessionStart");
  });
  pi.on("session_shutdown", async (_event, ctx) => {
    emit(ctx, "SessionEnd");
    await flush(sessionId);
  });
  pi.on("input", (event, ctx) => {
    if (event.source === "extension") return;
    last = ""; terminalError = undefined; terminalSent = false;
    emit(ctx, "UserPromptSubmit");
  });
  pi.on("tool_execution_start", (event, ctx) => {
    const extra: Record<string, unknown> = { tool_name: event.toolName };
    if (config.includeToolArgs) {
      const tool = toolArg(event.args);
      if (tool) extra.tool = tool;
    }
    emit(ctx, "PreToolUse", extra, true);
  });
  pi.on("tool_execution_end", (event, ctx) => {
    if (event.isError) {
      const result = event.result as { content?: unknown } | undefined;
      emit(ctx, "PostToolUseFailure", {
        tool_name: event.toolName, error: textContent(result?.content, 200) || "Tool failed",
      }, true);
    } else emit(ctx, "PostToolUse", { tool_name: event.toolName }, true);
  });
  pi.on("turn_end", (event) => {
    if (event.message.role !== "assistant") return;
    last = textContent(event.message.content, 160);
    terminalError = event.outcome === "error" || event.message.stopReason === "error"
      ? event.message.errorMessage || "Agent failed" : undefined;
  });
  pi.on("agent_settled", (event, ctx) => {
    if (terminalSent) return;
    terminalSent = true;
    if (event.aborted) emit(ctx, "Interrupt");
    else if (terminalError !== undefined) {
      emit(ctx, "StopFailure", { error: terminalError || "Agent failed" });
    } else emit(ctx, "Stop", { last });
  });
  pi.on("session_before_compact", (event, ctx) => emit(ctx, "PreCompact", { trigger: event.reason }));
  pi.on("session_compact", (event, ctx) => emit(ctx, "PostCompact", { trigger: event.reason }));
  pi.on("session_compact_failed", (event, ctx) => emit(ctx, "Notification", {
    notification_type: "compact_failed", trigger: event.reason,
    ...(event.errorMessage ? { error: oneLine(event.errorMessage, 200) } : {}),
  }));
}
