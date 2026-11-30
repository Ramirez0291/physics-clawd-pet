# 本机定制说明（Claude CLI 联动 + 右键余额）

基于上游 **v2.7.0**（tag `v2.7.0`）的本地分支 `feat/claude-lifecycle-duck-balance`。

## 功能

### 1. 跟着 Claude Code 启停

- 启动 `claude`（SessionStart hook）时，如果宠物没在运行，hook 会自己拉起
  `clawd-pet.exe --claude-autostart --claude-session <id> --claude-pid <pid>`。
- **只有自动拉起的实例**会在最后一个 Claude 会话结束后退出：
  - 正常结束由 `SessionEnd` 触发，等 8 秒退出，避免 `/clear`、`resume` 误退；
  - 如果 Claude 被强行关闭、`SessionEnd` 丢失，后台看门狗每 5 秒检查会话对应的
    `claude.exe` 是否还活着，进程消失后同样走 8 秒退出。
- 手动启动的宠物不跟随退出。
- **一窗一宠**：每个还活着的 Claude 会话对应一只宠物。主宠绑定第一个会话，其余会话各召唤一只
  同皮肤的全尺寸伙伴（最多主宠 + 5 只）；会话结束或对应 `claude.exe` 进程消失时，对应宠物退场。
  每只宠物的心情、权限/等待/完成气泡都跟着自己的会话，气泡会锚在那只宠物头顶。
  `/clear` 只换会话 id，不会让宠物消失。超过 6 个窗口时多出来的会话暂时没有独立宠物。
- 其它 AI 工具（Codex / DSH / Antigravity）仍走 v2.7 原有的阵营伙伴机制；一窗一宠只针对 Claude Code。

### 2. 右键宠物：鸭叫 + DeepSeek 余额

- 右键落在宠物身上：
  - 播放 `public/sounds/duck-squeak.ogg`（真实橡皮鸭叫声，CC BY-SA 4.0，见同目录
    `ATTRIBUTION.md`；WebView 不支持时退回 WebAudio 合成）；
  - 用 `~/.claude/settings.json` 里的 `ANTHROPIC_AUTH_TOKEN` 请求
    `https://api.deepseek.com/user/balance`，在宠物头顶气泡显示余额。
- 如果 Claude Code 当前不是 DeepSeek 端点，气泡会提示不支持；可用环境变量
  `CLAWD_BALANCE_URL` 覆盖余额接口 URL。
- 原来的右键调教面板改为 **Shift + 右键**；托盘左键/菜单仍可打开调教面板。

### 3. 诊断日志

- hook 生命周期日志：`%TEMP%\clawd-pet-hook.log`（仅 SessionStart / SessionEnd）。
- 启动错误：`%TEMP%\clawd-pet-startup.log`。

## 从源码构建（Windows）

前置：Rust stable（MSVC）+ Visual Studio 2022 Build Tools（C++ 工作负载）+ Node.js。
必须在 VS 的 MSVC 环境里运行 cargo/tauri：

```bat
call "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
cd <仓库目录>
npm ci
npm run typecheck
npm test
cargo test --manifest-path src-tauri\Cargo.toml
npm run tauri build -- --no-bundle
```

产物：`src-tauri\target\release\clawd-pet.exe`。可以退出旧版后直接用新 exe 覆盖
`%LOCALAPPDATA%\Clawd Pet\clawd-pet.exe`，也可以改用
`npm run tauri build -- --bundles nsis` 生成安装包。运行安装包前建议备份
`~/.claude/settings.json`，旧版 NSIS 预卸载可能删掉 hooks。
