//! 파일 입출력의 안전장치.
//!
//! 원칙: 화면(WebView)이 넘긴 임의 경로는 읽지 않는다. 경로는 Rust가 OS 대화상자로
//! 직접 받은 것만 쓰며, 읽기 전에 확장자와 크기를 확인한다.

use std::fs::File;
use std::io::Read;
use std::path::Path;

use crate::error::AppError;

/// 가져오기 파일(SQL·JSON) 크기 상한: 20MB
pub const MAX_IMPORT_BYTES: u64 = 20 * 1024 * 1024;

/// 확장자를 대소문자 구분 없이 확인한다. `foo.erd.json`은 `json`으로 본다.
pub fn check_extension(path: &Path, allowed: &[&str]) -> Result<(), AppError> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    if allowed.iter().any(|a| a.eq_ignore_ascii_case(&ext)) {
        Ok(())
    } else {
        Err(AppError::UnsupportedExtension(ext))
    }
}

/// 크기 상한을 넘는 파일은 읽지 않는다. 읽는 도중 파일이 커져도 상한까지만 읽는다.
pub fn read_limited(path: &Path, limit: u64) -> Result<Vec<u8>, AppError> {
    let file = File::open(path)?;
    let size = file.metadata()?.len();
    if size > limit {
        return Err(AppError::FileTooLarge { size, limit });
    }
    let mut buf = Vec::with_capacity(size as usize);
    file.take(limit + 1).read_to_end(&mut buf)?;
    if buf.len() as u64 > limit {
        return Err(AppError::FileTooLarge {
            size: buf.len() as u64,
            limit,
        });
    }
    Ok(buf)
}

/// 디코딩 결과. `encoding`은 화면에 보여 줄 이름이다(예: "UTF-8", "EUC-KR").
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DecodedText {
    pub text: String,
    pub encoding: String,
    /// 변환할 수 없는 바이트가 있어 대체 문자(U+FFFD)로 바꿨는지
    pub had_errors: bool,
}

const UTF8_BOM: &[u8] = &[0xEF, 0xBB, 0xBF];

/// UTF-8(BOM 포함)을 먼저 확인하고, 아니면 인코딩을 추정해 UTF-8 문자열로 바꾼다.
/// 국내 레거시 MySQL 덤프는 EUC-KR(CP949)인 경우가 있다.
pub fn decode_text(bytes: &[u8]) -> DecodedText {
    if let Some(rest) = bytes.strip_prefix(UTF8_BOM) {
        let text = String::from_utf8_lossy(rest);
        let had_errors = matches!(text, std::borrow::Cow::Owned(_));
        return DecodedText {
            text: text.into_owned(),
            encoding: "UTF-8 (BOM)".into(),
            had_errors,
        };
    }
    if let Ok(text) = std::str::from_utf8(bytes) {
        return DecodedText {
            text: text.to_owned(),
            encoding: "UTF-8".into(),
            had_errors: false,
        };
    }
    let mut detector = chardetng::EncodingDetector::new(chardetng::Iso2022JpDetection::Deny);
    detector.feed(bytes, true);
    // UTF-8은 위에서 이미 걸렀으므로 여기서는 레거시 인코딩만 추정한다
    let encoding = detector.guess(Some(b"kr"), chardetng::Utf8Detection::Deny);
    let (text, _, had_errors) = encoding.decode(bytes);
    DecodedText {
        text: text.into_owned(),
        encoding: encoding.name().to_owned(),
        had_errors,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::path::PathBuf;

    fn temp_file(name: &str, bytes: &[u8]) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("erd-studio-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(name);
        File::create(&path).unwrap().write_all(bytes).unwrap();
        path
    }

    #[test]
    fn extension_check_ignores_case_and_rejects_others() {
        assert!(check_extension(Path::new("dump.SQL"), &["sql"]).is_ok());
        assert!(check_extension(Path::new("shop.erd.json"), &["json"]).is_ok());
        assert!(matches!(
            check_extension(Path::new("setup.exe"), &["sql", "json"]),
            Err(AppError::UnsupportedExtension(ext)) if ext == "exe"
        ));
        assert!(check_extension(Path::new("no_extension"), &["sql"]).is_err());
    }

    #[test]
    fn read_limited_rejects_files_over_limit() {
        let path = temp_file("big.sql", &[b'a'; 11]);
        assert!(matches!(
            read_limited(&path, 10),
            Err(AppError::FileTooLarge {
                size: 11,
                limit: 10
            })
        ));
        assert_eq!(read_limited(&path, 11).unwrap().len(), 11);
    }

    #[test]
    fn decodes_utf8_with_and_without_bom() {
        let plain = decode_text("CREATE TABLE 회원 (id INT);".as_bytes());
        assert_eq!(plain.encoding, "UTF-8");
        assert_eq!(plain.text, "CREATE TABLE 회원 (id INT);");

        let mut with_bom = UTF8_BOM.to_vec();
        with_bom.extend_from_slice("SELECT 1;".as_bytes());
        let bom = decode_text(&with_bom);
        assert_eq!(bom.encoding, "UTF-8 (BOM)");
        assert_eq!(bom.text, "SELECT 1;");
    }

    #[test]
    fn decodes_euc_kr_dump() {
        let source = "CREATE TABLE member (\n  member_id BIGINT NOT NULL COMMENT '회원 번호',\n  name VARCHAR(50) NOT NULL COMMENT '회원 이름',\n  email VARCHAR(255) COMMENT '이메일 주소'\n) COMMENT='회원 정보를 저장하는 테이블';";
        let (bytes, _, unmappable) = encoding_rs::EUC_KR.encode(source);
        assert!(!unmappable);
        let decoded = decode_text(&bytes);
        assert_eq!(decoded.encoding, "EUC-KR");
        assert_eq!(decoded.text, source);
        assert!(!decoded.had_errors);
    }
}
