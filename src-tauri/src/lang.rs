//! 界面语言：七种，默认跟随系统，也可以在托盘菜单、小助手或调教面板里选一种。
//! 这里是唯一的一份：托盘菜单、窗口标题、原生侧的错误提示按它选，网页通过 get_language 和 "language" 事件跟着走。

use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::OnceLock;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Lang {
    ZhCn,
    ZhTw,
    En,
    Ja,
    Ko,
    Fr,
    Es,
}

impl Lang {
    /// 菜单里的顺序，和 src/i18n/index.ts 的 LANG_NAMES 一致
    pub const ALL: [Lang; 7] = [Lang::ZhCn, Lang::ZhTw, Lang::En, Lang::Ja, Lang::Ko, Lang::Fr, Lang::Es];

    pub fn code(self) -> &'static str {
        match self {
            Lang::ZhCn => "zh-CN",
            Lang::ZhTw => "zh-TW",
            Lang::En => "en",
            Lang::Ja => "ja",
            Lang::Ko => "ko",
            Lang::Fr => "fr",
            Lang::Es => "es",
        }
    }

    /// 用这种语言自己的写法，切错了也认得出来
    pub fn name(self) -> &'static str {
        match self {
            Lang::ZhCn => "简体中文",
            Lang::ZhTw => "繁體中文（台灣）",
            Lang::En => "English",
            Lang::Ja => "日本語",
            Lang::Ko => "한국어",
            Lang::Fr => "Français",
            Lang::Es => "Español",
        }
    }
}

/// "跟随系统"在设置文件和菜单里的写法
pub const AUTO: &str = "auto";

/// 用户选的语言：0 = 跟随系统，其余是 Lang::ALL 里的序号 + 1
static CHOICE: AtomicU8 = AtomicU8::new(0);

pub fn choice() -> Option<Lang> {
    let i = CHOICE.load(Ordering::Relaxed) as usize;
    i.checked_sub(1).map(|i| Lang::ALL[i])
}

pub fn set_choice(lang: Option<Lang>) {
    let i = lang.and_then(|l| Lang::ALL.iter().position(|x| *x == l)).map_or(0, |i| i + 1);
    CHOICE.store(i as u8, Ordering::Relaxed);
}

/// 设置里的写法："auto" 或语言代码；不认识返回 None
pub fn parse_setting(s: &str) -> Option<Option<Lang>> {
    if s == AUTO {
        return Some(None);
    }
    Lang::ALL.into_iter().find(|l| l.code() == s).map(Some)
}

pub fn setting_code(choice: Option<Lang>) -> &'static str {
    choice.map_or(AUTO, Lang::code)
}

pub fn system_lang() -> Lang {
    static SYSTEM: OnceLock<Lang> = OnceLock::new();
    *SYSTEM.get_or_init(crate::platform::ui_language)
}

/// 现在用的语言
pub fn lang() -> Lang {
    choice().unwrap_or_else(system_lang)
}

/// "zh-Hans-CN"、"ja-JP"、"en-US" 这种语言标签。港澳台和标了 Hant 的用繁体，没有的语言用英文。
/// 规则和 src/i18n/index.ts 的 matchLang 一致。（Windows 给的是 LANGID，不走这里。）
#[cfg_attr(windows, allow(dead_code))]
pub fn from_tag(tag: &str) -> Lang {
    let tag = tag.to_ascii_lowercase();
    let mut parts = tag.split(['-', '_']);
    match parts.next().unwrap_or("") {
        "zh" => {
            let rest: Vec<_> = parts.collect();
            if !rest.contains(&"hans") && rest.iter().any(|p| matches!(*p, "hant" | "tw" | "hk" | "mo")) {
                Lang::ZhTw
            } else {
                Lang::ZhCn
            }
        }
        "ja" => Lang::Ja,
        "ko" => Lang::Ko,
        "fr" => Lang::Fr,
        "es" => Lang::Es,
        _ => Lang::En,
    }
}

/// 同一样东西的七种语言版本；少写一种编译不过
pub struct By<T> {
    pub zh_cn: T,
    pub zh_tw: T,
    pub en: T,
    pub ja: T,
    pub ko: T,
    pub fr: T,
    pub es: T,
}

impl<T> By<T> {
    pub fn get(&self, lang: Lang) -> &T {
        match lang {
            Lang::ZhCn => &self.zh_cn,
            Lang::ZhTw => &self.zh_tw,
            Lang::En => &self.en,
            Lang::Ja => &self.ja,
            Lang::Ko => &self.ko,
            Lang::Fr => &self.fr,
            Lang::Es => &self.es,
        }
    }
}

/// 按当前语言挑一句
pub fn tr(by: By<&str>) -> String {
    by.get(lang()).to_string()
}

/// 同上，把句子里的 {} 换成 value（错误原因、错误码……）
pub fn tr_with(by: By<&str>, value: impl std::fmt::Display) -> String {
    by.get(lang()).replacen("{}", &value.to_string(), 1)
}

/// "说明：原因" 里的冒号
pub fn colon() -> &'static str {
    match lang() {
        Lang::ZhCn | Lang::ZhTw | Lang::Ja => "：",
        Lang::Fr => " : ",
        Lang::En | Lang::Ko | Lang::Es => ": ",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn language_tags_match_the_frontend_rules() {
        for (tag, lang) in [
            ("zh-CN", Lang::ZhCn),
            ("zh", Lang::ZhCn),
            ("zh-Hans-CN", Lang::ZhCn),
            ("zh-Hans-HK", Lang::ZhCn),
            ("zh-SG", Lang::ZhCn),
            ("zh-Hant-TW", Lang::ZhTw),
            ("zh_TW", Lang::ZhTw),
            ("zh-HK", Lang::ZhTw),
            ("ja-JP", Lang::Ja),
            ("ko-KR", Lang::Ko),
            ("fr-CA", Lang::Fr),
            ("es-419", Lang::Es),
            ("en-US", Lang::En),
            ("de-DE", Lang::En),
            ("", Lang::En),
        ] {
            assert_eq!(from_tag(tag), lang, "{tag}");
        }
    }

    #[test]
    fn settings_round_trip() {
        assert_eq!(parse_setting(AUTO), Some(None));
        assert_eq!(setting_code(None), AUTO);
        for l in Lang::ALL {
            assert_eq!(parse_setting(setting_code(Some(l))), Some(Some(l)));
        }
        assert_eq!(parse_setting("de"), None);
        assert_eq!(parse_setting(""), None);
    }
}
