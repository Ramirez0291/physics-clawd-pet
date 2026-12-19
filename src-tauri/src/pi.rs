//! pi（@earendil-works/pi-coding-agent）联动。
//!
//! pi 没有 shell hooks，会自动加载 `<agent_dir>/extensions` 下的 TypeScript 扩展。
//! 扩展文件名固定，不能把内容哈希放进文件名：旧文件仍会被自动加载并重复发送事件。
//! 升级时直接按字节比较，第一次覆盖用户已有的同名扩展前保留一份非 `.ts` 备份。
//! 配置只管理 enabled / host / port / tokenFile 四键，其余设置原样保留。
//! pi 没有可同步返回审批决定的权限事件，所以这里永远不支持桌宠气泡审批。

use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};

use crate::claude::{self, HookStatus};

pub const PLUGIN: &str = include_str!("../pi/clawd-pet.ts");

pub fn home() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("PI_CODING_AGENT_DIR").filter(|d| !d.is_empty()) {
        return Some(PathBuf::from(dir));
    }
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
    Some(PathBuf::from(home).join(".pi").join("agent"))
}

fn extension_path(agent_dir: &Path) -> PathBuf {
    agent_dir.join("extensions").join("clawd-pet.ts")
}

fn config_path(agent_dir: &Path) -> PathBuf {
    agent_dir.join("clawd-pet.json")
}

fn read(path: &Path) -> Result<Map<String, Value>, String> {
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Map::new()),
        Err(e) => return Err(format!("Read {}: {e}", path.display())),
    };
    serde_json::from_str::<Value>(text.trim_start_matches('\u{feff}'))
        .map_err(|e| format!("Read {}: {e}", path.display()))?
        .as_object()
        .cloned()
        .ok_or_else(|| format!("Read {}: expected a JSON object", path.display()))
}

fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("Create {}: {e}", dir.display()))?;
    }
    let tmp = path.with_extension(format!("{}.clawd-tmp", path.extension().and_then(|x| x.to_str()).unwrap_or_default()));
    std::fs::write(&tmp, bytes).map_err(|e| format!("Write {}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, path).map_err(|e| format!("Save {}: {e}", path.display()))
}

fn write_config(path: &Path, settings: &Map<String, Value>) -> Result<(), String> {
    let backup = path.with_extension("json.clawd-backup");
    if path.exists() && !backup.exists() {
        std::fs::copy(path, &backup).map_err(|e| format!("Back up {}: {e}", path.display()))?;
    }
    let text = serde_json::to_string_pretty(settings).map_err(|e| format!("Write {}: {e}", path.display()))? + "\n";
    atomic_write(path, text.as_bytes())
}

fn absolute_utf8(path: &Path) -> Result<String, String> {
    let absolute = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir().map_err(|e| format!("Resolve {}: {e}", path.display()))?.join(path)
    };
    absolute
        .to_str()
        .map(str::to_string)
        .ok_or_else(|| format!("{}: token file path is not UTF-8", absolute.display()))
}

pub fn install_at(agent_dir: &Path, token_file: &Path, _permission: bool) -> Result<(), String> {
    let extension = extension_path(agent_dir);
    if let Some(dir) = extension.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("Create {}: {e}", dir.display()))?;
    }
    let existing = match std::fs::read(&extension) {
        Ok(bytes) => Some(bytes),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(format!("Read {}: {e}", extension.display())),
    };
    if existing.as_deref() != Some(PLUGIN.as_bytes()) {
        let backup = extension.with_extension("ts.clawd-backup");
        if existing.is_some() && !backup.exists() {
            std::fs::copy(&extension, &backup).map_err(|e| format!("Back up {}: {e}", extension.display()))?;
        }
        atomic_write(&extension, PLUGIN.as_bytes())?;
    }

    let path = config_path(agent_dir);
    let mut settings = read(&path)?;
    settings.insert("enabled".into(), json!(true));
    settings.insert("host".into(), json!("127.0.0.1"));
    settings.insert("port".into(), json!(claude::PORT));
    settings.insert("tokenFile".into(), json!(absolute_utf8(token_file)?));
    write_config(&path, &settings)
}

pub fn install(token_file: &Path, permission: bool) -> Result<(), String> {
    let home = home().ok_or("Could not find the pi agent folder")?;
    install_at(&home, token_file, permission)
}

pub fn uninstall_at(agent_dir: &Path) -> Result<(), String> {
    let path = config_path(agent_dir);
    if !path.exists() {
        return Ok(());
    }
    let mut settings = read(&path)?;
    settings.insert("enabled".into(), json!(false));
    write_config(&path, &settings)
}

pub fn uninstall() -> Result<(), String> {
    match home() {
        Some(home) => uninstall_at(&home),
        None => Ok(()),
    }
}

pub fn status_at(agent_dir: &Path, token_file: &Path) -> HookStatus {
    let path = config_path(agent_dir);
    let mut st = HookStatus {
        installed: false,
        permission: false,
        current: false,
        settings_path: path.display().to_string(),
        error: None,
    };
    let settings = match read(&path) {
        Ok(settings) => settings,
        Err(e) => {
            st.error = Some(e);
            return st;
        }
    };
    st.installed = settings.get("enabled").and_then(Value::as_bool) == Some(true);
    let token_file = match absolute_utf8(token_file) {
        Ok(path) => path,
        Err(e) => {
            st.error = Some(e);
            return st;
        }
    };
    let expected = settings.get("enabled").and_then(Value::as_bool) == Some(true)
        && settings.get("host").and_then(Value::as_str) == Some("127.0.0.1")
        && settings.get("port").and_then(Value::as_u64) == Some(claude::PORT as u64)
        && settings.get("tokenFile").and_then(Value::as_str) == Some(token_file.as_str());
    st.current = expected && std::fs::read(extension_path(agent_dir)).is_ok_and(|bytes| bytes == PLUGIN.as_bytes());
    st
}

pub fn status(token_file: &Path) -> HookStatus {
    match home() {
        Some(home) => status_at(&home, token_file),
        None => HookStatus {
            installed: false,
            permission: false,
            current: false,
            settings_path: String::new(),
            error: Some("Could not find the pi agent folder".into()),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("clawd pi テスト {name} {}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn read_config(home: &Path) -> Map<String, Value> {
        read(&config_path(home)).unwrap()
    }

    #[test]
    fn home_prefers_pi_coding_agent_dir() {
        let dir = temp_dir("home");
        let old = std::env::var_os("PI_CODING_AGENT_DIR");
        std::env::set_var("PI_CODING_AGENT_DIR", &dir);
        let actual = home();
        if let Some(old) = old {
            std::env::set_var("PI_CODING_AGENT_DIR", old);
        } else {
            std::env::remove_var("PI_CODING_AGENT_DIR");
        }
        assert_eq!(actual, Some(dir.clone()));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn install_writes_extension_and_config() {
        let home = temp_dir("fresh");
        let token = home.join("token.json");
        install_at(&home, &token, true).unwrap();
        assert_eq!(std::fs::read_to_string(extension_path(&home)).unwrap(), PLUGIN);
        let settings = read_config(&home);
        assert_eq!(settings["enabled"], true);
        assert_eq!(settings["host"], "127.0.0.1");
        assert_eq!(settings["port"], claude::PORT);
        assert_eq!(settings["tokenFile"], json!(token.to_str().unwrap()));
        let text = std::fs::read_to_string(config_path(&home)).unwrap();
        assert!(text.ends_with("\n"));
        let st = status_at(&home, &token);
        assert!(st.installed && st.current && !st.permission);
        let _ = std::fs::remove_dir_all(home);
    }

    #[test]
    fn install_preserves_user_keys_and_is_idempotent() {
        let home = temp_dir("keys");
        let token = home.join("token.json");
        let original = r#"{
  "enabled": false,
  "host": "localhost",
  "port": 1,
  "tokenFile": "old",
  "includeToolArgs": true,
  "modes": ["rpc", "json"],
  "unknown": { "keep": "yes" }
}
"#;
        std::fs::write(config_path(&home), original).unwrap();
        install_at(&home, &token, false).unwrap();
        let once = std::fs::read_to_string(config_path(&home)).unwrap();
        install_at(&home, &token, true).unwrap();
        assert_eq!(std::fs::read_to_string(config_path(&home)).unwrap(), once);
        let settings = read_config(&home);
        assert_eq!(settings["includeToolArgs"], true);
        assert_eq!(settings["modes"], json!(["rpc", "json"]));
        assert_eq!(settings["unknown"], json!({ "keep": "yes" }));
        assert_eq!(std::fs::read_to_string(config_path(&home).with_extension("json.clawd-backup")).unwrap(), original);
        let _ = std::fs::remove_dir_all(home);
    }

    #[test]
    fn install_backs_up_existing_extension_once() {
        let home = temp_dir("backup");
        let token = home.join("token.json");
        let extension = extension_path(&home);
        std::fs::create_dir_all(extension.parent().unwrap()).unwrap();
        std::fs::write(&extension, "first user version").unwrap();
        install_at(&home, &token, false).unwrap();
        let backup = extension.with_extension("ts.clawd-backup");
        assert_eq!(std::fs::read_to_string(&backup).unwrap(), "first user version");
        assert_ne!(backup.extension().and_then(|x| x.to_str()), Some("ts"));
        std::fs::write(&extension, "second user version").unwrap();
        install_at(&home, &token, false).unwrap();
        assert_eq!(std::fs::read_to_string(backup).unwrap(), "first user version");
        let _ = std::fs::remove_dir_all(home);
    }

    #[test]
    fn status_detects_current_stale_disabled_and_missing() {
        let home = temp_dir("status");
        let token = home.join("token.json");
        let missing = status_at(&home, &token);
        assert!(!missing.installed && !missing.current && missing.error.is_none());
        install_at(&home, &token, false).unwrap();
        assert!(status_at(&home, &token).current);
        assert!(!status_at(&home, &home.join("other.json")).current);
        std::fs::write(extension_path(&home), "stale").unwrap();
        let stale = status_at(&home, &token);
        assert!(stale.installed && !stale.current);
        install_at(&home, &token, false).unwrap();
        uninstall_at(&home).unwrap();
        let disabled = status_at(&home, &token);
        assert!(!disabled.installed && !disabled.current);
        let _ = std::fs::remove_dir_all(home);
    }

    #[test]
    fn uninstall_only_disables_and_preserves_config() {
        let home = temp_dir("uninstall");
        let token = home.join("token.json");
        uninstall_at(&home).unwrap();
        assert!(!config_path(&home).exists());
        install_at(&home, &token, false).unwrap();
        let before = read_config(&home);
        uninstall_at(&home).unwrap();
        let after = read_config(&home);
        assert_eq!(after["enabled"], false);
        for (key, value) in before {
            if key != "enabled" {
                assert_eq!(after.get(&key), Some(&value));
            }
        }
        assert_eq!(std::fs::read_to_string(extension_path(&home)).unwrap(), PLUGIN);
        let _ = std::fs::remove_dir_all(home);
    }

    #[test]
    fn invalid_json_is_left_untouched() {
        let home = temp_dir("invalid");
        let token = home.join("token.json");
        let path = config_path(&home);
        std::fs::write(&path, "{ definitely not json\n").unwrap();
        assert!(install_at(&home, &token, false).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{ definitely not json\n");
        assert!(uninstall_at(&home).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{ definitely not json\n");
        let _ = std::fs::remove_dir_all(home);
    }

    #[test]
    fn non_ascii_agent_dir_round_trips() {
        let home = temp_dir("非 ASCII 路径");
        let token = home.join("配置").join("claude-bridge.json");
        install_at(&home, &token, false).unwrap();
        let settings = read_config(&home);
        assert_eq!(settings["tokenFile"].as_str(), token.to_str());
        assert!(token.to_str().unwrap().contains("非 ASCII 路径"));
        assert!(status_at(&home, &token).current);
        uninstall_at(&home).unwrap();
        assert_eq!(read_config(&home)["tokenFile"].as_str(), token.to_str());
        let _ = std::fs::remove_dir_all(home);
    }
}
