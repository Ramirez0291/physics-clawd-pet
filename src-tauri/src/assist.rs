//! 小助手：日历文本解码、下载出错的提示（与平台无关）。键鼠空闲时长、下载、选文件这些系统能力在 platform 里。

use crate::lang::{colon, tr, tr_with, By};
use crate::platform;

/// 日历文件最大多大（超过就当出错，免得把内存吃光）
pub const MAX_BODY: usize = 20 * 1024 * 1024;

/// 下载失败的原因：各平台把系统错误码翻成这个，提示文字只写一份
pub enum NetError {
    Timeout,
    Dns,
    Connect,
    Tls,
    BadUrl,
    /// 没单独翻译的系统错误码
    Code(i64),
}

/// "说明：原因"
pub fn net_error(what: &str, why: NetError) -> String {
    let why = match why {
        NetError::Timeout => tr(By {
            zh_cn: "超时",
            zh_tw: "逾時",
            en: "timed out",
            ja: "タイムアウトしました",
            ko: "시간이 초과되었습니다",
            fr: "délai dépassé",
            es: "se agotó el tiempo de espera",
        }),
        NetError::Dns => tr(By {
            zh_cn: "域名解析失败",
            zh_tw: "無法解析網域名稱",
            en: "could not resolve the host name",
            ja: "ホスト名を解決できませんでした",
            ko: "호스트 이름을 찾을 수 없습니다",
            fr: "nom de domaine introuvable",
            es: "no se encontró el servidor",
        }),
        NetError::Connect => tr(By {
            zh_cn: "连接失败",
            zh_tw: "連線失敗",
            en: "connection failed",
            ja: "接続できませんでした",
            ko: "연결하지 못했습니다",
            fr: "échec de la connexion",
            es: "falló la conexión",
        }),
        NetError::Tls => tr(By {
            zh_cn: "安全连接（TLS）失败",
            zh_tw: "安全連線（TLS）失敗",
            en: "secure connection (TLS) failed",
            ja: "セキュア接続（TLS）に失敗しました",
            ko: "보안 연결(TLS)에 실패했습니다",
            fr: "échec de la connexion sécurisée (TLS)",
            es: "falló la conexión segura (TLS)",
        }),
        NetError::BadUrl => tr(By {
            zh_cn: "地址格式不对",
            zh_tw: "網址格式不正確",
            en: "invalid URL",
            ja: "URLの形式が正しくありません",
            ko: "주소 형식이 올바르지 않습니다",
            fr: "adresse non valide",
            es: "la dirección no es válida",
        }),
        NetError::Code(code) => tr_with(
            By {
                zh_cn: "错误码 {}",
                zh_tw: "錯誤碼 {}",
                en: "error code {}",
                ja: "エラーコード {}",
                ko: "오류 코드 {}",
                fr: "code d'erreur {}",
                es: "código de error {}",
            },
            code,
        ),
    };
    format!("{what}{}{why}", colon())
}

pub fn cannot_reach() -> String {
    tr(By {
        zh_cn: "连不上服务器",
        zh_tw: "無法連線到伺服器",
        en: "Could not reach the server",
        ja: "サーバーに接続できません",
        ko: "서버에 연결할 수 없습니다",
        fr: "Serveur injoignable",
        es: "No se pudo conectar con el servidor",
    })
}

/// 地址格式错误（解析不了）
pub fn bad_url() -> String {
    tr(By {
        zh_cn: "地址格式不对",
        zh_tw: "網址格式不正確",
        en: "Invalid URL",
        ja: "URLの形式が正しくありません",
        ko: "주소 형식이 올바르지 않습니다",
        fr: "Adresse non valide",
        es: "La dirección no es válida",
    })
}

pub fn unsupported_scheme() -> String {
    tr(By {
        zh_cn: "只支持 http / https / webcal 地址",
        zh_tw: "只支援 http / https / webcal 網址",
        en: "Only http / https / webcal URLs are supported",
        ja: "http / https / webcal のURLのみ対応しています",
        ko: "http / https / webcal 주소만 지원합니다",
        fr: "Seules les adresses http / https / webcal sont acceptées",
        es: "Solo se admiten direcciones http / https / webcal",
    })
}

pub fn http_status(status: i64) -> String {
    tr_with(
        By {
            zh_cn: "服务器返回 HTTP {}",
            zh_tw: "伺服器回傳 HTTP {}",
            en: "The server returned HTTP {}",
            ja: "サーバーが HTTP {} を返しました",
            ko: "서버가 HTTP {}을(를) 반환했습니다",
            fr: "Le serveur a répondu HTTP {}",
            es: "El servidor respondió HTTP {}",
        },
        status,
    )
}

pub fn too_large() -> String {
    tr(By {
        zh_cn: "日历文件太大了",
        zh_tw: "行事曆檔案太大了",
        en: "The calendar file is too large",
        ja: "カレンダーファイルが大きすぎます",
        ko: "캘린더 파일이 너무 큽니다",
        fr: "Le fichier d'agenda est trop volumineux",
        es: "El archivo de calendario es demasiado grande",
    })
}

/// iCalendar 规定是 UTF-8，但现实里有不守规矩的：
/// UTF-16（记事本"Unicode"、PowerShell 5.1 的 `>`）带 BOM；
/// 老的グループウェア（サイボウズ、desknet's NEO）和旧版 Outlook 导出的是系统代码页（日文系统 Shift_JIS、中文系统 GBK）。
pub fn decode_text(bytes: Vec<u8>) -> String {
    let utf16 = |rest: &[u8], big_endian: bool| {
        let units: Vec<u16> = rest
            .chunks_exact(2)
            .map(|c| if big_endian { u16::from_be_bytes([c[0], c[1]]) } else { u16::from_le_bytes([c[0], c[1]]) })
            .collect();
        String::from_utf16_lossy(&units)
    };
    if let Some(rest) = bytes.strip_prefix(&[0xFF, 0xFE]) {
        return utf16(rest, false);
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFE, 0xFF]) {
        return utf16(rest, true);
    }
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).map(<[u8]>::to_vec).unwrap_or(bytes);
    match String::from_utf8(bytes) {
        Ok(s) => s,
        Err(e) => {
            let bytes = e.into_bytes();
            // 不是合法 UTF-8：先当系统代码页试（严格模式，有非法字节就放弃），都不行才把坏字节替换掉
            platform::decode_system_codepage(&bytes).unwrap_or_else(|| String::from_utf8_lossy(&bytes).into_owned())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn idle_is_sane() {
        // 跑测试的时候不可能几天没碰过电脑
        assert!(platform::idle_ms() < 7 * 24 * 3600 * 1000);
    }

    #[test]
    fn decode_strips_bom() {
        assert_eq!(decode_text(b"\xEF\xBB\xBFBEGIN:VCALENDAR".to_vec()), "BEGIN:VCALENDAR");
    }

    #[test]
    fn decode_utf8_japanese_is_untouched() {
        assert_eq!(decode_text("SUMMARY:会議 ☕\n".as_bytes().to_vec()), "SUMMARY:会議 ☕\n");
    }

    #[test]
    fn decode_utf16_with_bom() {
        let mut le = vec![0xFF, 0xFE];
        le.extend("SUMMARY:会議".encode_utf16().flat_map(u16::to_le_bytes));
        assert_eq!(decode_text(le), "SUMMARY:会議");
        let mut be = vec![0xFE, 0xFF];
        be.extend("SUMMARY:会議".encode_utf16().flat_map(u16::to_be_bytes));
        assert_eq!(decode_text(be), "SUMMARY:会議");
    }

    /// 需要联网：cargo test -- --ignored
    #[test]
    #[ignore]
    fn fetch_public_calendar() {
        let get = |url: &str| platform::http_get(url).map(decode_text);
        let text = get("https://calendars.icloud.com/holidays/cn_zh.ics").expect("download");
        assert!(text.contains("BEGIN:VCALENDAR"), "{}", &text[..text.len().min(200)]);
        assert!(get("https://calendars.icloud.com/holidays/does-not-exist.ics").is_err());
        assert!(get("ftp://example.com/x.ics").is_err());
    }
}
