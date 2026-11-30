//! DeepSeek 余额查询：右键宠物时用。
//!
//! 直接复用 Claude Code 当前使用的 DeepSeek Key（~/.claude/settings.json 的 env），
//! 走系统 WinHTTP 请求 https://api.deepseek.com/user/balance，不把 Key 交给前端。

use serde_json::Value;

use crate::lang::tr;

/// 前端气泡显示用的余额信息
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BalanceInfo {
    pub currency: String,
    pub total: String,
    pub granted: String,
    pub topped_up: String,
    pub available: bool,
}

#[tauri::command]
pub fn fetch_balance() -> Result<BalanceInfo, String> {
    fetch()
}

pub fn fetch() -> Result<BalanceInfo, String> {
    let (token, base) = claude_env()?;
    let url = balance_url(&base)?;
    let headers = [
        ("Authorization", format!("Bearer {token}")),
        ("Accept", "application/json".to_string()),
    ];
    let body = crate::platform::http_get_auth(&url, &headers)?;
    parse_balance(&body)
}

/// 从 Claude Code 的 settings.json 里取 DeepSeek Key 和 Base URL
fn claude_env() -> Result<(String, String), String> {
    let path = crate::claude::settings_path().ok_or_else(|| {
        tr("找不到 Claude Code 配置目录", "Claude Code の設定フォルダが見つかりません", "Could not find the Claude Code config folder")
    })?;
    let bytes = std::fs::read(&path).map_err(|e| {
        tr(
            &format!("读取 {} 失败：{e}", path.display()),
            &format!("{} の読み込みに失敗しました：{e}", path.display()),
            &format!("Could not read {}: {e}", path.display()),
        )
    })?;
    let text = String::from_utf8(bytes).map_err(|_| {
        tr(
            "settings.json 不是 UTF-8，无法读取余额配置",
            "settings.json がUTF-8ではないため、残高設定を読み取れません",
            "settings.json is not UTF-8, so the balance settings could not be read",
        )
    })?;
    let value: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|e| {
        tr(
            &format!("settings.json 格式不对：{e}"),
            &format!("settings.json の形式が正しくありません：{e}"),
            &format!("settings.json is not valid JSON: {e}"),
        )
    })?;
    let env = value.get("env").and_then(Value::as_object).ok_or_else(|| {
        tr(
            "Claude Code 配置里没有 env，找不到 DeepSeek Key",
            "Claude Code の設定に env がなく、DeepSeek Key が見つかりません",
            "Claude Code settings have no env block, so no DeepSeek key was found",
        )
    })?;
    let token = env
        .get("ANTHROPIC_AUTH_TOKEN")
        .and_then(Value::as_str)
        .or_else(|| env.get("ANTHROPIC_API_KEY").and_then(Value::as_str))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            tr(
                "没有找到 DeepSeek API Key（ANTHROPIC_AUTH_TOKEN / ANTHROPIC_API_KEY）",
                "DeepSeek API Key（ANTHROPIC_AUTH_TOKEN / ANTHROPIC_API_KEY）が見つかりません",
                "No DeepSeek API key found (ANTHROPIC_AUTH_TOKEN / ANTHROPIC_API_KEY)",
            )
        })?;
    let base = env.get("ANTHROPIC_BASE_URL").and_then(Value::as_str).unwrap_or("").to_string();
    Ok((token.to_string(), base))
}

/// 只对 DeepSeek 的 Anthropic 兼容端点查余额；允许用 CLAWD_BALANCE_URL 覆盖
fn balance_url(base: &str) -> Result<String, String> {
    if let Ok(url) = std::env::var("CLAWD_BALANCE_URL") {
        let url = url.trim();
        if !url.is_empty() {
            return Ok(url.to_string());
        }
    }
    if base.to_ascii_lowercase().contains("deepseek.com") {
        Ok("https://api.deepseek.com/user/balance".to_string())
    } else {
        Err(tr(
            "当前 Claude Code 使用的不是 DeepSeek API，暂不支持余额查询",
            "現在の Claude Code は DeepSeek API ではないため、残高照会に対応していません",
            "Claude Code is not using the DeepSeek API, so balance lookup is unavailable",
        ))
    }
}

fn parse_balance(bytes: &[u8]) -> Result<BalanceInfo, String> {
    let value: Value = serde_json::from_slice(bytes).map_err(|e| {
        tr(
            &format!("DeepSeek 返回了无法解析的数据：{e}"),
            &format!("DeepSeek から解析できないデータが返されました：{e}"),
            &format!("DeepSeek returned unreadable data: {e}"),
        )
    })?;
    let available = value.get("is_available").and_then(Value::as_bool).unwrap_or(false);
    let infos = value.get("balance_infos").and_then(Value::as_array).ok_or_else(|| {
        tr(
            "DeepSeek 返回里没有 balance_infos",
            "DeepSeek の応答に balance_infos がありません",
            "DeepSeek's response has no balance_infos",
        )
    })?;
    // 用户在中国区通常只有 CNY；有多个币种时优先人民币
    let info = infos
        .iter()
        .find(|i| i.get("currency").and_then(Value::as_str) == Some("CNY"))
        .or_else(|| infos.first())
        .ok_or_else(|| {
            tr("DeepSeek 返回的余额列表为空", "DeepSeek の残高リストが空です", "DeepSeek returned an empty balance list")
        })?;
    let text = |key: &str| {
        info.get(key).and_then(Value::as_str).unwrap_or("0").to_string()
    };
    Ok(BalanceInfo {
        currency: info.get("currency").and_then(Value::as_str).unwrap_or("CNY").to_string(),
        total: text("total_balance"),
        granted: text("granted_balance"),
        topped_up: text("topped_up_balance"),
        available,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_cny_balance() {
        let body = br#"{
            "is_available": true,
            "balance_infos": [
                { "currency": "USD", "total_balance": "1.00", "granted_balance": "0.00", "topped_up_balance": "1.00" },
                { "currency": "CNY", "total_balance": "110.00", "granted_balance": "10.00", "topped_up_balance": "100.00" }
            ]
        }"#;
        let b = parse_balance(body).unwrap();
        assert_eq!(b.currency, "CNY");
        assert_eq!(b.total, "110.00");
        assert_eq!(b.granted, "10.00");
        assert_eq!(b.topped_up, "100.00");
        assert!(b.available);
    }

    #[test]
    fn deepseek_base_maps_to_balance_url() {
        assert_eq!(balance_url("https://api.deepseek.com/anthropic").unwrap(), "https://api.deepseek.com/user/balance");
        assert!(balance_url("https://api.anthropic.com").is_err());
    }

    /// 手动联调：`cargo test -- --ignored --nocapture` 会真的请求一次 DeepSeek
    #[test]
    #[ignore]
    fn fetches_real_deepseek_balance() {
        let b = fetch().expect("DeepSeek balance");
        eprintln!("balance: {} {} (available={})", b.total, b.currency, b.available);
        assert!(!b.total.is_empty());
    }
}
