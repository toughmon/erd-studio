//! 문서 검증.
//!
//! 파일 열기, JSON 가져오기, ACP 에이전트가 만든 결과는 모두 신뢰하지 않는 입력이다.
//! 화면에 넣기 전에 반드시 여기를 통과시킨다. 문제는 JSON 경로와 함께 모두 모아 돌려준다.

use std::collections::HashSet;

use serde::Serialize;
use ts_rs::TS;

use crate::model::{ErdDocument, Table};

pub const SUPPORTED_VERSION: u32 = 1;
pub const MAX_TABLES: usize = 5_000;
pub const MAX_COLUMNS_PER_TABLE: usize = 1_000;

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
            format!(
                "지원하지 않는 버전입니다: {} (지원: {SUPPORTED_VERSION})",
                doc.version
            ),
        ));
    }
    if doc.tables.len() > MAX_TABLES {
        issues.push(issue(
            "$.tables",
            format!(
                "테이블이 너무 많습니다: {}개 (최대 {MAX_TABLES}개)",
                doc.tables.len()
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
                "테이블 이름이 비어 있습니다",
            ));
        } else if !table_names.insert(table.name.to_lowercase()) {
            issues.push(issue(
                format!("{tpath}.name"),
                format!("테이블 이름이 중복됩니다: {}", table.name),
            ));
        }
        validate_table(table, &tpath, &mut issues);
    }

    for (ri, rel) in doc.relationships.iter().enumerate() {
        let rpath = format!("$.relationships[{ri}]");
        for (end_name, end) in [("from", &rel.from), ("to", &rel.to)] {
            let epath = format!("{rpath}.{end_name}");
            let Some(table) = find_table(doc, &end.table) else {
                issues.push(issue(
                    format!("{epath}.table"),
                    format!("없는 테이블입니다: {}", end.table),
                ));
                continue;
            };
            if end.columns.is_empty() {
                issues.push(issue(format!("{epath}.columns"), "컬럼이 비어 있습니다"));
            }
            for (ci, col) in end.columns.iter().enumerate() {
                if !has_column(table, col) {
                    issues.push(issue(
                        format!("{epath}.columns[{ci}]"),
                        format!("{} 테이블에 없는 컬럼입니다: {col}", table.name),
                    ));
                }
            }
        }
        if rel.from.columns.len() != rel.to.columns.len() {
            issues.push(issue(
                format!("{rpath}.to.columns"),
                format!(
                    "from과 to의 컬럼 수가 다릅니다 ({}개, {}개)",
                    rel.from.columns.len(),
                    rel.to.columns.len()
                ),
            ));
        }
    }

    issues
}

fn validate_table(table: &Table, tpath: &str, issues: &mut Vec<ValidationIssue>) {
    if table.columns.len() > MAX_COLUMNS_PER_TABLE {
        issues.push(issue(
            format!("{tpath}.columns"),
            format!(
                "컬럼이 너무 많습니다: {}개 (최대 {MAX_COLUMNS_PER_TABLE}개)",
                table.columns.len()
            ),
        ));
        return;
    }
    let mut column_names = HashSet::new();
    for (ci, col) in table.columns.iter().enumerate() {
        let cpath = format!("{tpath}.columns[{ci}]");
        if col.name.trim().is_empty() {
            issues.push(issue(format!("{cpath}.name"), "컬럼 이름이 비어 있습니다"));
        } else if !column_names.insert(col.name.to_lowercase()) {
            issues.push(issue(
                format!("{cpath}.name"),
                format!("컬럼 이름이 중복됩니다: {}", col.name),
            ));
        }
        if col.data_type.trim().is_empty() {
            issues.push(issue(format!("{cpath}.type"), "값이 비어 있습니다"));
        }
    }
    for (ii, index) in table.indexes.iter().enumerate() {
        for (ci, col) in index.columns.iter().enumerate() {
            if !has_column(table, col) {
                issues.push(issue(
                    format!("{tpath}.indexes[{ii}].columns[{ci}]"),
                    format!("없는 컬럼입니다: {col}"),
                ));
            }
        }
    }
}

/// 이름 비교 기준. 중복 검사와 참조 검사가 같은 기준을 쓴다 (MySQL 컬럼명처럼 대소문자 무시)
fn same_name(a: &str, b: &str) -> bool {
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
    fn rejects_unsupported_version() {
        let mut doc = sample();
        doc.version = 2;
        assert_eq!(paths(&validate(&doc)), vec!["$.version"]);
    }
}
