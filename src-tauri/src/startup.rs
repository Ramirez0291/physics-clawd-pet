//! Startup errors must be visible even when the tray or WebView fails to start.

use std::fs::OpenOptions;
use std::io::{self, Write};
use std::path::PathBuf;

pub fn log(message: &str) -> io::Result<PathBuf> {
    eprintln!("Clawd Pet: {message}");
    // Keep this outside the config directory so it works when that directory is inaccessible.
    let path = std::env::temp_dir().join("clawd-pet-startup.log");
    let mut file = OpenOptions::new().create(true).append(true).open(&path)?;
    let version = env!("CARGO_PKG_VERSION");
    writeln!(file, "Clawd Pet {version} (pid {}): {message}", std::process::id())?;
    Ok(path)
}

pub fn report(message: &str) {
    let log = log(message);
    #[cfg(windows)]
    {
        use crate::lang::{tr, By};
        let title = tr(By {
            zh_cn: "Clawd Pet 启动问题",
            zh_tw: "Clawd Pet 啟動問題",
            en: "Clawd Pet startup problem",
            ja: "Clawd Pet の起動時エラー",
            ko: "Clawd Pet 시작 오류",
            fr: "Problème au démarrage de Clawd Pet",
            es: "Problema al iniciar Clawd Pet",
        });
        let detail = match log {
            Ok(path) => {
                let label = tr(By {
                    zh_cn: "诊断日志",
                    zh_tw: "診斷記錄",
                    en: "Diagnostic log",
                    ja: "診断ログ",
                    ko: "진단 로그",
                    fr: "Journal de diagnostic",
                    es: "Registro de diagnóstico",
                });
                format!("{label}\n{}", path.display())
            }
            Err(e) => {
                let label = tr(By {
                    zh_cn: "无法写入诊断日志",
                    zh_tw: "無法寫入診斷記錄",
                    en: "Could not write the diagnostic log",
                    ja: "診断ログを書き込めません",
                    ko: "진단 로그를 쓸 수 없습니다",
                    fr: "Impossible d'écrire le journal de diagnostic",
                    es: "No se pudo escribir el registro de diagnóstico",
                });
                format!("{label}\n{e}")
            }
        };
        crate::platform::show_startup_problem(&title, &format!("{message}\n\n{detail}"));
    }
    #[cfg(not(windows))]
    let _ = log;
}
