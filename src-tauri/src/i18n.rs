//! 화면 언어 (한국어 / English).
//! 화면이 고른 언어를 `set_locale`로 받아, 파일 대화상자·창 닫기 확인·메뉴·오류 문구에 쓴다.
//! 화면이 알려 주기 전(앱이 막 뜰 때)은 한국어다.

use std::sync::atomic::{AtomicBool, Ordering};

static ENGLISH: AtomicBool = AtomicBool::new(false);

/// 지금 화면 언어가 영어인지
pub fn english() -> bool {
    ENGLISH.load(Ordering::Relaxed)
}

/// 언어를 바꾼다. 바뀌었으면 true
pub fn set_english(english: bool) -> bool {
    ENGLISH.swap(english, Ordering::Relaxed) != english
}

/// 영어 개수 표현: `count(1, "column")` → "1 column", `count(2, "column")` → "2 columns"
pub fn count(n: usize, word: &str) -> String {
    if n == 1 {
        format!("1 {word}")
    } else {
        format!("{n} {word}s")
    }
}

/// 고정 문구를 지금 언어로 고른다
pub fn pick(ko: &'static str, en: &'static str) -> &'static str {
    if english() { en } else { ko }
}

/// `format!`처럼 쓰되 한국어·영어 형식 문자열을 함께 받는다.
/// `tr!("테이블 {name}", "Table {name}")`
#[macro_export]
macro_rules! tr {
    ($ko:literal, $en:literal $(,)?) => {
        if $crate::i18n::english() { format!($en) } else { format!($ko) }
    };
    ($ko:literal, $en:literal, $($arg:tt)*) => {
        if $crate::i18n::english() { format!($en, $($arg)*) } else { format!($ko, $($arg)*) }
    };
}

/// 화면 언어를 바꾼다 ("ko" | "en"). macOS에서는 메뉴도 다시 만든다
#[tauri::command]
pub fn set_locale<R: tauri::Runtime>(app: tauri::AppHandle<R>, locale: String) {
    if !set_english(locale == "en") {
        return;
    }
    #[cfg(target_os = "macos")]
    if let Ok(menu) = crate::window_guard::macos_menu::build(&app) {
        let _ = app.set_menu(menu);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}

#[cfg(test)]
mod tests {
    // 테스트는 언어를 바꾸지 않는다 (전역 값이라 병렬 테스트가 서로 영향을 준다)
    #[test]
    fn korean_until_the_screen_sets_a_locale() {
        let name = "member";
        assert_eq!(tr!("테이블 {name}", "Table {name}"), "테이블 member");
        assert_eq!(tr!("{}개", "{} items", 3), "3개");
        assert_eq!(super::pick("가", "a"), "가");
    }
}
