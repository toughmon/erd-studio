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

fn find_table<'a>(doc: &'a ErdDocument, name: &str) -> Option<&'a Table> {
    doc.tables
        .iter()
        .find(|t| t.name.eq_ignore_ascii_case(name))
}

fn has_column(table: &Table, name: &str) -> bool {
    table
        .columns
        .iter()
        .any(|c| c.name.eq_ignore_ascii_case(name))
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
    fn rejects_unsupported_version() {
        let mut doc = sample();
        doc.version = 2;
        assert_eq!(paths(&validate(&doc)), vec!["$.version"]);
    }
}
