// @ts-nocheck —— 用假的 ExtensionAPI 和 node:net 驱动 pi 扩展，不需要安装 pi 本体
// pi 扩展（src-tauri/pi/clawd-pet.ts）：验证真实事件名、默认脱敏和断线容错。
import net from 'node:net';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

type Listener = (...args: any[]) => any;
const extensionUrl = pathToFileURL(resolve('src-tauri/pi/clawd-pet.ts')).href;
let importId = 0;

/** 假的宠物：每条短连接只收一行 JSON，随后按桥接协议回 ok。 */
async function fakePet() {
  const got: any[] = [];
  const server = net.createServer((sock) => {
    let buf = '';
    sock.on('data', (d) => {
      buf += d.toString();
      if (!buf.includes('\n')) return;
      got.push(JSON.parse(buf.slice(0, buf.indexOf('\n'))));
      sock.end('ok\n');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as net.AddressInfo).port;
  return { got, port, close: () => new Promise<void>((r) => server.close(() => r())) };
}

async function mount(port: number) {
  const dir = await mkdtemp(join(tmpdir(), 'clawd pi テスト '));
  process.env.PI_CODING_AGENT_DIR = dir;
  const tokenFile = join(dir, 'claude-bridge.json');
  await writeFile(tokenFile, JSON.stringify({ token: 'tok' }));
  await writeFile(join(dir, 'clawd-pet.json'), JSON.stringify({
    enabled: true,
    host: '127.0.0.1',
    port,
    tokenFile,
    includeToolArgs: false,
    modes: ['tui', 'rpc'],
  }));

  // 用运行时的 URL 避免 TypeScript 把 pi 本体当成项目依赖；每个用例拿到独立模块状态。
  const { default: clawdPet } = await import(/* @vite-ignore */ `${extensionUrl}?test=${++importId}`);
  const handlers: Record<string, Listener[]> = {};
  const pi = { on: (name: string, fn: Listener) => (handlers[name] ??= []).push(fn) };
  clawdPet(pi);
  const ctx = {
    mode: 'tui',
    cwd: 'E:/work/デモ',
    sessionManager: { getSessionId: () => 'session-1' },
  };
  const fire = async (name: string, event: object = {}) => {
    for (const handler of handlers[name] ?? []) await handler(event, ctx);
  };
  return { dir, fire, handlers };
}

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 100 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
};

let cleanup: (() => void | Promise<void>)[] = [];
const oldAgentDir = process.env.PI_CODING_AGENT_DIR;
afterEach(async () => {
  for (const fn of cleanup) await fn();
  cleanup = [];
  if (oldAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = oldAgentDir;
});

describe('pi extension', () => {
  it('maps pi lifecycle and tool events without forwarding prompts, args or results', async () => {
    const pet = await fakePet();
    const ext = await mount(pet.port);
    cleanup.push(pet.close, () => rm(ext.dir, { recursive: true, force: true }));

    await ext.fire('session_start');
    await ext.fire('input', { source: 'user', text: 'secret prompt' });
    await ext.fire('tool_execution_start', {
      toolCallId: 'call-1', toolName: 'bash', args: { command: 'secret args' },
    });
    await ext.fire('tool_execution_end', {
      toolCallId: 'call-1', toolName: 'bash', isError: false,
      result: { content: [{ type: 'text', text: 'secret result' }] },
    });
    await ext.fire('tool_execution_end', {
      toolCallId: 'call-2', toolName: 'bash', isError: true,
      result: { content: [{ type: 'text', text: 'Exit code 7' }] },
    });
    await ext.fire('agent_settled', { aborted: true });
    await until(() => pet.got.length >= 6);

    expect(pet.got.map((m) => m.event).sort()).toEqual([
      'SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'Interrupt',
    ].sort());
    expect(pet.got.every((m) => m.provider === 'pi' && m.token === 'tok' && m.session_id === 'pi:session-1')).toBe(true);
    expect(pet.got.find((m) => m.event === 'PreToolUse')).toMatchObject({ tool_name: 'bash', cwd: 'E:/work/デモ' });
    expect(pet.got.find((m) => m.event === 'PostToolUseFailure')).toMatchObject({ tool_name: 'bash', error: 'Exit code 7' });
    expect(pet.got.every((m) => !('prompt' in m) && !('args' in m) && !('tool_input' in m) && !('result' in m))).toBe(true);
    const raw = JSON.stringify(pet.got);
    expect(raw).not.toContain('secret prompt');
    expect(raw).not.toContain('secret args');
    expect(raw).not.toContain('secret result');
  });

  it('does not throw when the pet is not listening', async () => {
    const ext = await mount(1);
    cleanup.push(() => rm(ext.dir, { recursive: true, force: true }));
    await expect(ext.fire('session_start')).resolves.toBeUndefined();
    await expect(ext.fire('input', { source: 'user', text: 'hello' })).resolves.toBeUndefined();
    await expect(ext.fire('tool_execution_start', { toolName: 'read', args: { path: 'x' } })).resolves.toBeUndefined();
    await expect(ext.fire('session_shutdown')).resolves.toBeUndefined();
  });
});
