//! 열었거나 저장한 ERD 파일의 위치 관리와 저장.
//!
//! 화면(WebView)에는 파일 경로 대신 번호(handle)만 준다. 화면은 "이 번호의 파일에 저장"만
//! 요청할 수 있고, 경로는 사용자가 OS 대화상자로 고른 것만 Rust가 기억한다.

use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};

use crate::error::AppError;
use crate::model::ErdDocument;

#[derive(Default)]
pub struct DocumentFiles {
    inner: Mutex<Inner>,
}

#[derive(Default)]
struct Inner {
    next: u32,
    paths: HashMap<u32, PathBuf>,
}

impl DocumentFiles {
    /// 사용자가 대화상자로 고른 경로를 기억하고 번호를 돌려준다
    pub fn register(&self, path: PathBuf) -> u32 {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((&handle, _)) = inner.paths.iter().find(|(_, p)| **p == path) {
            return handle;
        }
        inner.next += 1;
        let handle = inner.next;
        inner.paths.insert(handle, path);
        handle
    }

    pub fn path(&self, handle: u32) -> Option<PathBuf> {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.paths.get(&handle).cloned()
    }
}

/// 확장자가 없거나 다르면 `.erd.json`을 붙인다 ("shop" → "shop.erd.json", "shop.erd" → "shop.erd.json")
pub fn with_document_extension(path: PathBuf) -> PathBuf {
    let is_json = path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("json"));
    if is_json {
        return path;
    }
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let suffix = if name.to_ascii_lowercase().ends_with(".erd") {
        ".json"
    } else {
        ".erd.json"
    };
    path.with_file_name(format!("{name}{suffix}"))
}

/// 저장을 한 번에 하나씩만 한다 (같은 파일에 동시에 쓰면 내용이 섞일 수 있다)
static WRITE_LOCK: Mutex<()> = Mutex::new(());
/// 임시 파일 이름이 겹치지 않게 붙이는 번호
static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// 문서를 JSON으로 저장한다
pub fn write_document(path: &Path, document: &ErdDocument) -> Result<(), AppError> {
    let mut json =
        serde_json::to_vec_pretty(document).map_err(|e| AppError::Io(std::io::Error::other(e)))?;
    json.push(b'\n');
    write_atomic(path, &json)
}

/// 확장자가 `.sql`이 아니면 붙인다 ("shop" → "shop.sql")
pub fn with_sql_extension(path: PathBuf) -> PathBuf {
    with_extension_named(path, "sql")
}

/// 확장자가 `ext`가 아니면 이름 끝에 붙인다 (`a.b` → `a.b.ext`)
pub fn with_extension_named(path: PathBuf, ext: &str) -> PathBuf {
    if path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case(ext))
    {
        return path;
    }
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    path.with_file_name(format!("{name}.{ext}"))
}

/// 임시 파일에 쓴 뒤 바꿔치기한다. 쓰는 도중 실패해도 기존 파일은 그대로 남는다
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), AppError> {
    let _guard = WRITE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = path.parent().unwrap_or_else(|| Path::new("."));
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "document.erd.json".to_string());
    let temp = dir.join(format!(
        ".{name}.{}.{}.tmp",
        std::process::id(),
        TEMP_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    let result = (|| {
        // create_new: 이미 있는 파일(남이 미리 만든 링크 포함)에는 쓰지 않는다
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        std::fs::rename(&temp, path)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    result.map_err(AppError::Io)
}

pub fn file_name_of(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::load_document;

    #[test]
    fn adds_document_extension_when_missing() {
        let p = |s: &str| with_document_extension(PathBuf::from(s));
        assert_eq!(p("/a/shop"), PathBuf::from("/a/shop.erd.json"));
        assert_eq!(p("/a/shop.erd"), PathBuf::from("/a/shop.erd.json"));
        assert_eq!(p("/a/shop.JSON"), PathBuf::from("/a/shop.JSON"));
        assert_eq!(p("/a/shop.sql"), PathBuf::from("/a/shop.sql.erd.json"));

        let q = |s: &str| with_sql_extension(PathBuf::from(s));
        assert_eq!(q("/a/shop"), PathBuf::from("/a/shop.sql"));
        assert_eq!(q("/a/shop.SQL"), PathBuf::from("/a/shop.SQL"));
        assert_eq!(q("/a/shop.txt"), PathBuf::from("/a/shop.txt.sql"));
    }

    #[test]
    fn handles_are_stable_per_path() {
        let files = DocumentFiles::default();
        let a = files.register(PathBuf::from("/a.erd.json"));
        let b = files.register(PathBuf::from("/b.erd.json"));
        assert_ne!(a, b);
        assert_eq!(files.register(PathBuf::from("/a.erd.json")), a);
        assert_eq!(files.path(b), Some(PathBuf::from("/b.erd.json")));
        assert_eq!(files.path(999), None);
    }

    #[test]
    fn written_documents_load_back_and_leave_no_temp_files() {
        let dir = std::env::temp_dir().join(format!("erd-studio-save-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let sample = load_document(
            &Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/json/sample-shop.erd.json"),
        )
        .unwrap()
        .document;

        let path = dir.join("saved.erd.json");
        write_document(&path, &sample).unwrap();
        write_document(&path, &sample).unwrap(); // 덮어쓰기
        assert_eq!(load_document(&path).unwrap().document, sample);
        let leftovers: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn concurrent_saves_to_one_file_never_corrupt_it() {
        let dir = std::env::temp_dir().join(format!("erd-studio-race-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let sample = load_document(
            &Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/json/sample-shop.erd.json"),
        )
        .unwrap()
        .document;
        let path = dir.join("race.erd.json");

        std::thread::scope(|scope| {
            for i in 0..8 {
                let mut doc = sample.clone();
                doc.name = Some(format!("v{i}"));
                let path = &path;
                scope.spawn(move || write_document(path, &doc).unwrap());
            }
        });
        let saved = load_document(&path).unwrap().document;
        assert!(saved.name.is_some_and(|n| n.starts_with('v')));
        let entries = std::fs::read_dir(&dir).unwrap().count();
        assert_eq!(entries, 1, "only the saved file remains");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
