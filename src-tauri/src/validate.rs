//! 문서 검증.
//!
//! 파일 열기, JSON 가져오기, ACP 에이전트가 만든 결과는 모두 신뢰하지 않는 입력이다.
//! 화면에 넣기 전에 반드시 여기를 통과시킨다. 문제는 JSON 경로와 함께 모두 모아 돌려준다.

use crate::i18n::pick;
use std::collections::HashSet;

use serde::Serialize;
use ts_rs::TS;

use crate::model::{ErdDocument, Table};

pub const SUPPORTED_VERSION: u32 = 1;
pub const MAX_TABLES: usize = 5_000;
pub const MAX_COLUMNS_PER_TABLE: usize = 1_000;
/// 카드 폭 범위 (화면의 src/model/cardSize.ts와 맞춘다)
pub const MIN_CARD_WIDTH: f64 = 160.0;
pub const MAX_CARD_WIDTH: f64 = 1200.0;
pub const MAX_RELATIONSHIPS: usize = 50_000;
/// 이름(테이블·컬럼·인덱스) 길이 상한 (글자 수). MySQL은 64자지만 다른 DB에서 온 이름도 받는다
pub const MAX_NAME_CHARS: usize = 255;
/// 논리명·설명·타입·기본값 길이 상한 (글자 수)
pub const MAX_TEXT_CHARS: usize = 16_384;
pub const MAX_NOTES: usize = 1_000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct ValidationIssue {
    /// 예: `$.tables[3].columns[2].type`
    pub path: String,
    pub message: String,
}

fn issue(path: impl Into<String>, message: impl Into<String>) -> ValidationIssue {
    ValidationIssue {
        path: path.into(),
        message: message.into(),
    }
}

/// 문제가 없으면 빈 목록을 돌려준다.
pub fn validate(doc: &ErdDocument) -> Vec<ValidationIssue> {
    let mut issues = Vec::new();

    if doc.version != SUPPORTED_VERSION {
        issues.push(issue(
            "$.version",
            tr!(
                "지원하지 않는 버전입니다: {} (지원: {SUPPORTED_VERSION})",
                "Unsupported version: {} (supported: {SUPPORTED_VERSION})",
                doc.version
            ),
        ));
    }
    if doc.tables.len() > MAX_TABLES {
        issues.push(issue(
            "$.tables",
            tr!(
                "테이블이 너무 많습니다: {}개 (최대 {MAX_TABLES}개)",
                "Too many tables: {} (limit {MAX_TABLES})",
                doc.tables.len()
            ),
        ));
        return issues;
    }

    if doc.relationships.len() > MAX_RELATIONSHIPS {
        issues.push(issue(
            "$.relationships",
            tr!(
                "관계가 너무 많습니다: {}개 (최대 {MAX_RELATIONSHIPS}개)",
                "Too many relationships: {} (limit {MAX_RELATIONSHIPS})",
                doc.relationships.len()
            ),
        ));
        return issues;
    }

    let mut table_names = HashSet::new();
    for (ti, table) in doc.tables.iter().enumerate() {
        let tpath = format!("$.tables[{ti}]");
        if table.name.trim().is_empty() {
            issues.push(issue(
                format!("{tpath}.name"),
                pick("테이블 이름이 비어 있습니다", "The table name is empty"),
            ));
        } else if !table_names.insert(table.name.to_lowercase()) {
            issues.push(issue(
                format!("{tpath}.name"),
                tr!(
                    "테이블 이름이 중복됩니다: {}",
                    "Duplicate table name: {}",
                    table.name
                ),
            ));
        }
        validate_table(table, &tpath, &mut issues);
    }

    validate_notes(doc, &mut issues);

    for (ri, rel) in doc.relationships.iter().enumerate() {
        let rpath = format!("$.relationships[{ri}]");
        for (end_name, end) in [("from", &rel.from), ("to", &rel.to)] {
            let epath = format!("{rpath}.{end_name}");
            let Some(table) = find_table(doc, &end.table) else {
                issues.push(issue(
                    format!("{epath}.table"),
                    tr!("없는 테이블입니다: {}", "No such table: {}", end.table),
                ));
                continue;
            };
            if end.columns.is_empty() {
                issues.push(issue(
                    format!("{epath}.columns"),
                    pick("컬럼이 비어 있습니다", "No columns given"),
                ));
            }
            if let Some(dup) = first_duplicate(&end.columns) {
                issues.push(issue(
                    format!("{epath}.columns"),
                    tr!(
                        "같은 컬럼이 두 번 들어 있습니다: {dup}",
                        "The same column appears twice: {dup}"
                    ),
                ));
            }
            for (ci, col) in end.columns.iter().enumerate() {
                if !has_column(table, col) {
                    issues.push(issue(
                        format!("{epath}.columns[{ci}]"),
                        tr!(
                            "{} 테이블에 없는 컬럼입니다: {col}",
                            "Table {} has no column {col}",
                            table.name
                        ),
                    ));
                }
            }
        }
        if rel.from.columns.len() != rel.to.columns.len() {
            issues.push(issue(
                format!("{rpath}.to.columns"),
                tr!(
                    "from과 to의 컬럼 수가 다릅니다 ({}개, {}개)",
                    "from and to have different column counts ({} and {})",
                    rel.from.columns.len(),
                    rel.to.columns.len()
                ),
            ));
        }
    }

    issues
}

/// 대소문자를 무시하고 처음으로 겹치는 이름
fn first_duplicate(names: &[String]) -> Option<&str> {
    let mut seen = HashSet::new();
    names
        .iter()
        .find(|n| !seen.insert(n.to_lowercase()))
        .map(String::as_str)
}

fn validate_notes(doc: &ErdDocument, issues: &mut Vec<ValidationIssue>) {
    if doc.notes.len() > MAX_NOTES {
        issues.push(issue(
            "$.notes",
            tr!(
                "메모가 너무 많습니다: {}개 (최대 {MAX_NOTES}개)",
                "Too many notes: {} (limit {MAX_NOTES})",
                doc.notes.len()
            ),
        ));
        return;
    }
    let mut ids = HashSet::new();
    for (i, note) in doc.notes.iter().enumerate() {
        let npath = format!("$.notes[{i}]");
        if note.id.trim().is_empty() {
            issues.push(issue(
                format!("{npath}.id"),
                pick("id가 비어 있습니다", "The id is empty"),
            ));
        } else if !ids.insert(note.id.as_str()) {
            issues.push(issue(
                format!("{npath}.id"),
                tr!("메모 id가 중복됩니다: {}", "Duplicate note id: {}", note.id),
            ));
        }
        check_len(
            Some(&note.id),
            MAX_NAME_CHARS,
            format!("{npath}.id"),
            issues,
        );
        check_len(
            Some(&note.text),
            MAX_TEXT_CHARS,
            format!("{npath}.text"),
            issues,
        );
        let numbers = [
            Some(note.position.x),
            Some(note.position.y),
            note.width,
            note.height,
        ];
        if numbers.iter().flatten().any(|v| !v.is_finite()) {
            issues.push(issue(
                format!("{npath}.position"),
                pick(
                    "좌표나 크기가 숫자가 아닙니다",
                    "A position or size is not a number",
                ),
            ));
        }
    }
}

fn check_len(value: Option<&str>, max: usize, path: String, issues: &mut Vec<ValidationIssue>) {
    if let Some(value) = value {
        let len = value.chars().count();
        if len > max {
            issues.push(issue(
                path,
                tr!(
                    "너무 깁니다: {len}자 (최대 {max}자)",
                    "Too long: {len} characters (limit {max})"
                ),
            ));
        }
    }
}

fn validate_table(table: &Table, tpath: &str, issues: &mut Vec<ValidationIssue>) {
    check_len(
        Some(&table.name),
        MAX_NAME_CHARS,
        format!("{tpath}.name"),
        issues,
    );
    check_len(
        table.logical_name.as_deref(),
        MAX_TEXT_CHARS,
        format!("{tpath}.logicalName"),
        issues,
    );
    check_len(
        table.comment.as_deref(),
        MAX_TEXT_CHARS,
        format!("{tpath}.comment"),
        issues,
    );
    if let Some(width) = table.width
        && !(MIN_CARD_WIDTH..=MAX_CARD_WIDTH).contains(&width)
    {
        issues.push(issue(
            format!("{tpath}.width"),
            tr!(
                "카드 폭은 {MIN_CARD_WIDTH}~{MAX_CARD_WIDTH} 사이여야 합니다: {width}",
                "The card width must be between {MIN_CARD_WIDTH} and {MAX_CARD_WIDTH}: {width}"
            ),
        ));
    }
    if table.columns.len() > MAX_COLUMNS_PER_TABLE {
        issues.push(issue(
            format!("{tpath}.columns"),
            tr!(
                "컬럼이 너무 많습니다: {}개 (최대 {MAX_COLUMNS_PER_TABLE}개)",
                "Too many columns: {} (limit {MAX_COLUMNS_PER_TABLE})",
                table.columns.len()
            ),
        ));
        return;
    }
    let mut column_names = HashSet::new();
    for (ci, col) in table.columns.iter().enumerate() {
        let cpath = format!("{tpath}.columns[{ci}]");
        if col.name.trim().is_empty() {
            issues.push(issue(
                format!("{cpath}.name"),
                pick("컬럼 이름이 비어 있습니다", "The column name is empty"),
            ));
        } else if !column_names.insert(col.name.to_lowercase()) {
            issues.push(issue(
                format!("{cpath}.name"),
                tr!(
                    "컬럼 이름이 중복됩니다: {}",
                    "Duplicate column name: {}",
                    col.name
                ),
            ));
        }
        if col.data_type.trim().is_empty() {
            issues.push(issue(
                format!("{cpath}.type"),
                pick("값이 비어 있습니다", "The value is empty"),
            ));
        }
        check_len(
            Some(&col.name),
            MAX_NAME_CHARS,
            format!("{cpath}.name"),
            issues,
        );
        for (field, value) in [
            ("type", Some(col.data_type.as_str())),
            ("logicalName", col.logical_name.as_deref()),
            ("comment", col.comment.as_deref()),
            ("default", col.default.as_deref()),
        ] {
            check_len(value, MAX_TEXT_CHARS, format!("{cpath}.{field}"), issues);
        }
    }
    let mut index_names = HashSet::new();
    for (ii, index) in table.indexes.iter().enumerate() {
        let ipath = format!("{tpath}.indexes[{ii}]");
        if index.name.trim().is_empty() {
            issues.push(issue(
                format!("{ipath}.name"),
                pick("인덱스 이름이 비어 있습니다", "The index name is empty"),
            ));
        } else if !index_names.insert(index.name.to_lowercase()) {
            issues.push(issue(
                format!("{ipath}.name"),
                tr!(
                    "인덱스 이름이 중복됩니다: {}",
                    "Duplicate index name: {}",
                    index.name
                ),
            ));
        }
        check_len(
            Some(&index.name),
            MAX_NAME_CHARS,
            format!("{ipath}.name"),
            issues,
        );
        if index.columns.is_empty() {
            issues.push(issue(
                format!("{ipath}.columns"),
                pick("컬럼이 비어 있습니다", "No columns given"),
            ));
        }
        if let Some(dup) = first_duplicate(&index.columns) {
            issues.push(issue(
                format!("{ipath}.columns"),
                tr!(
                    "같은 컬럼이 두 번 들어 있습니다: {dup}",
                    "The same column appears twice: {dup}"
                ),
            ));
        }
        for (ci, col) in index.columns.iter().enumerate() {
            if !has_column(table, col) {
                issues.push(issue(
                    format!("{tpath}.indexes[{ii}].columns[{ci}]"),
                    tr!("없는 컬럼입니다: {col}", "No such column: {col}"),
                ));
            }
        }
    }
}

/// 이름 비교 기준. 중복 검사와 참조 검사가 같은 기준을 쓴다 (MySQL 컬럼명처럼 대소문자 무시)
pub fn same_name(a: &str, b: &str) -> bool {
    a == b || a.to_lowercase() == b.to_lowercase()
}

fn find_table<'a>(doc: &'a ErdDocument, name: &str) -> Option<&'a Table> {
    doc.tables.iter().find(|t| same_name(&t.name, name))
}

fn find_column<'a>(table: &'a Table, name: &str) -> Option<&'a str> {
    table
        .columns
        .iter()
        .find(|c| same_name(&c.name, name))
        .map(|c| c.name.as_str())
}

fn has_column(table: &Table, name: &str) -> bool {
    find_column(table, name).is_some()
}

/// 검증을 통과한 외부 문서를 화면에 넣기 전에 다듬는다.
/// - 참조 이름을 정의된 이름으로 맞춘다 ([`canonicalize_names`])
/// - PK 컬럼은 NOT NULL로 본다
/// - 관계선 끝점 위치는 0~1 범위로, 숫자가 아니면 지운다
pub fn normalize(doc: &mut ErdDocument) {
    canonicalize_names(doc);
    for column in doc.tables.iter_mut().flat_map(|t| t.columns.iter_mut()) {
        if column.pk {
            column.nullable = false;
        }
    }
    for route in doc
        .relationships
        .iter_mut()
        .filter_map(|r| r.route.as_mut())
    {
        for anchor in [&mut route.from, &mut route.to] {
            if let Some(a) = anchor {
                if a.offset.is_finite() {
                    a.offset = a.offset.clamp(0.0, 1.0);
                } else {
                    *anchor = None;
                }
            }
        }
        if route.x.is_some_and(|x| !x.is_finite()) {
            route.x = None;
        }
        if route.y.is_some_and(|y| !y.is_finite()) {
            route.y = None;
        }
    }
}

/// 관계·인덱스·좌표가 가리키는 이름을 실제 정의된 이름으로 맞춘다.
///
/// 검증은 대소문자를 무시하고 참조를 찾지만 화면은 이름이 정확히 같아야 선을 잇는다.
/// `validate`를 통과한 문서에만 쓴다 (중복 이름이 없어야 대상이 하나로 정해진다).
pub fn canonicalize_names(doc: &mut ErdDocument) {
    let tables: Vec<Table> = doc.tables.clone();
    let canonical_end = |end: &mut crate::model::RelationshipEnd| {
        let Some(table) = tables.iter().find(|t| same_name(&t.name, &end.table)) else {
            return;
        };
        end.table.clone_from(&table.name);
        for col in &mut end.columns {
            if let Some(name) = find_column(table, col) {
                *col = name.to_string();
            }
        }
    };
    for rel in &mut doc.relationships {
        canonical_end(&mut rel.from);
        canonical_end(&mut rel.to);
    }

    for table in &mut doc.tables {
        let names: Vec<String> = table.columns.iter().map(|c| c.name.clone()).collect();
        for index in &mut table.indexes {
            for col in &mut index.columns {
                if let Some(name) = names.iter().find(|n| same_name(n, col)) {
                    col.clone_from(name);
                }
            }
        }
    }

    // 좌표 키: 정확히 같은 키가 이미 있으면 그것을 남긴다
    let keys: Vec<String> = doc.layout.keys().cloned().collect();
    for key in keys {
        let Some(table) = tables.iter().find(|t| same_name(&t.name, &key)) else {
            continue;
        };
        if table.name != key
            && let Some(position) = doc.layout.remove(&key)
        {
            doc.layout.entry(table.name.clone()).or_insert(position);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> ErdDocument {
        let raw = std::fs::read_to_string(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../fixtures/json/sample-shop.erd.json"),
        )
        .unwrap();
        serde_json::from_str(&raw).unwrap()
    }

    fn paths(issues: &[ValidationIssue]) -> Vec<&str> {
        issues.iter().map(|i| i.path.as_str()).collect()
    }

    #[test]
    fn sample_has_no_issues() {
        assert_eq!(validate(&sample()), vec![]);
    }

    #[test]
    fn reports_duplicate_table_names_case_insensitively() {
        let mut doc = sample();
        let mut dup = doc.tables[0].clone();
        dup.name = "MEMBER".into();
        doc.tables.push(dup);
        assert_eq!(paths(&validate(&doc)), vec!["$.tables[7].name"]);
    }

    #[test]
    fn reports_empty_column_type_with_path() {
        let mut doc = sample();
        doc.tables[3].columns[2].data_type = " ".into();
        let issues = validate(&doc);
        assert_eq!(paths(&issues), vec!["$.tables[3].columns[2].type"]);
        assert_eq!(issues[0].message, "값이 비어 있습니다");
    }

    #[test]
    fn checks_notes() {
        let mut doc = sample();
        let note = |id: &str| crate::model::Note {
            id: id.into(),
            text: "메모".into(),
            position: crate::model::Position { x: 0.0, y: 0.0 },
            width: None,
            height: None,
        };
        doc.notes = vec![note("n1"), note("n2")];
        assert!(validate(&doc).is_empty());
        doc.notes[1].id = "n1".into();
        doc.notes[0].width = Some(f64::NAN);
        let paths: Vec<String> = validate(&doc).into_iter().map(|i| i.path).collect();
        assert_eq!(paths, vec!["$.notes[0].position", "$.notes[1].id"]);
    }

    #[test]
    fn reports_broken_relationship_ends() {
        let mut doc = sample();
        doc.relationships[0].to.table = "members".into();
        doc.relationships[1].from.columns.push("name".into());
        assert_eq!(
            paths(&validate(&doc)),
            vec![
                "$.relationships[0].to.table",
                "$.relationships[1].to.columns"
            ]
        );
    }

    #[test]
    fn canonicalizes_references_to_defined_names() {
        let mut doc = sample();
        let parent = doc.relationships[0].to.table.clone();
        let parent_col = doc.relationships[0].to.columns[0].clone();
        doc.relationships[0].to.table = parent.to_uppercase();
        doc.relationships[0].to.columns[0] = parent_col.to_uppercase();
        let position = crate::model::Position { x: 10.0, y: 20.0 };
        doc.layout.remove(&parent);
        doc.layout.insert(parent.to_uppercase(), position);
        assert_eq!(validate(&doc), vec![]);

        canonicalize_names(&mut doc);
        assert_eq!(doc.relationships[0].to.table, parent);
        assert_eq!(doc.relationships[0].to.columns[0], parent_col);
        assert_eq!(doc.layout.get(&parent), Some(&position));
        assert!(!doc.layout.contains_key(&parent.to_uppercase()));
    }

    #[test]
    fn reports_broken_indexes_and_duplicate_columns() {
        let mut doc = sample();
        let mut index = crate::model::Index {
            name: " ".into(),
            columns: vec![],
            unique: false,
        };
        doc.tables[0].indexes.push(index.clone());
        index.name = "ix_a".into();
        index.columns = vec!["email".into(), "EMAIL".into()];
        doc.tables[0].indexes.push(index.clone());
        doc.tables[0].indexes.push(index);
        doc.relationships[0].from.columns = vec!["member_id".into(), "member_id".into()];
        doc.relationships[0].to.columns = vec!["member_id".into(), "member_id".into()];
        let found = paths(&validate(&doc))
            .into_iter()
            .map(str::to_string)
            .collect::<Vec<_>>();
        for expected in [
            "$.tables[0].indexes[0].name",
            "$.tables[0].indexes[0].columns",
            "$.tables[0].indexes[1].columns",
            "$.tables[0].indexes[2].name",
            "$.relationships[0].from.columns",
        ] {
            assert!(
                found.iter().any(|p| p == expected),
                "{expected} in {found:?}"
            );
        }
    }

    #[test]
    fn reports_overlong_text() {
        let mut doc = sample();
        doc.tables[0].comment = Some("가".repeat(MAX_TEXT_CHARS + 1));
        assert_eq!(paths(&validate(&doc)), vec!["$.tables[0].comment"]);
    }

    #[test]
    fn normalize_makes_pk_not_null_and_clamps_anchors() {
        let mut doc = sample();
        doc.tables[0].columns[0].nullable = true;
        doc.relationships[0].route = Some(crate::model::EdgeRoute {
            x: Some(f64::NAN),
            y: Some(3.0),
            from: Some(crate::model::EdgeAnchor {
                side: crate::model::AnchorSide::Left,
                offset: 7.0,
            }),
            to: None,
        });
        normalize(&mut doc);
        assert!(!doc.tables[0].columns[0].nullable);
        let route = doc.relationships[0].route.as_ref().unwrap();
        assert_eq!(route.x, None);
        assert_eq!(route.y, Some(3.0));
        assert_eq!(route.from.as_ref().unwrap().offset, 1.0);
    }

    #[test]
    fn rejects_unsupported_version() {
        let mut doc = sample();
        doc.version = 2;
        assert_eq!(paths(&validate(&doc)), vec!["$.version"]);
    }
}
