//! ERD 스키마 모델 (`erd-schema` v1).
//!
//! JSON 가져오기 형식이자 프로젝트 저장 형식이다. 이 파일이 단일 기준이며,
//! `cargo test`를 돌리면 아래 두 파일이 다시 만들어진다.
//! - `src/bindings/*.ts`: 화면에서 쓰는 TypeScript 타입 (ts-rs)
//! - `schema/erd-schema.v1.json`: 외부 도구용 JSON Schema (schemars)

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

fn default_true() -> bool {
    true
}

fn is_false(value: &bool) -> bool {
    !*value
}

/// ERD 문서 전체
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS, JsonSchema)]
#[serde(rename_all = "camelCase")]
#[schemars(title = "ERD Studio schema v1")]
#[ts(export)]
pub struct ErdDocument {
    /// 항상 "erd-schema"
    pub format: Format,
    /// 형식 버전. 현재 1
    pub version: u32,
    /// 다이어그램 이름
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub name: Option<String>,
    /// 대상 DBMS. 현재는 mysql만 지원
    #[serde(default)]
    pub dialect: Dialect,
    pub tables: Vec<Table>,
    #[serde(default)]
    pub relationships: Vec<Relationship>,
    /// 테이블 이름 → 캔버스 좌표. 없으면 자동 배치한다
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    #[ts(as = "Option<BTreeMap<String, Position>>", optional)]
    pub layout: BTreeMap<String, Position>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub view: Option<ViewSettings>,
    /// 캔버스 메모 (DDL과 무관한 설명용)
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<Note>>", optional)]
    pub notes: Vec<Note>,
}

/// 캔버스에 붙이는 메모
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS, JsonSchema)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Note {
    /// 문서 안에서 고유한 id
    pub id: String,
    #[serde(default)]
    pub text: String,
    pub position: Position,
    /// 크기 (없으면 기본 크기)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub width: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub height: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS, JsonSchema)]
#[ts(export)]
pub enum Format {
    #[serde(rename = "erd-schema")]
    ErdSchema,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS, JsonSchema)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum Dialect {
    #[default]
    Mysql,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS, JsonSchema)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Table {
    /// 물리명. 대소문자 구분 없이 중복 불가
    pub name: String,
    /// 논리명
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub logical_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub comment: Option<String>,
    pub columns: Vec<Column>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<Index>>", optional)]
    pub indexes: Vec<Index>,
    /// MySQL 테이블 옵션. DDL 내보내기 때 다시 출력한다
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub options: Option<TableOptions>,
    /// 엔티티 헤더 색상 (업무 영역 구분용)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub color: Option<HeaderColor>,
    /// 캔버스 카드 폭(px). 사용자가 끌어 정한 값이며, 없으면 내용에 맞춘다
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub width: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS, JsonSchema)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum HeaderColor {
    Slate,
    Blue,
    Teal,
    Green,
    Amber,
    Orange,
    Rose,
    Purple,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS, JsonSchema)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Column {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub logical_name: Option<String>,
    /// MySQL 타입 문자열 그대로. 예: "VARCHAR(255)", "ENUM('Y','N')"
    #[serde(rename = "type")]
    pub data_type: String,
    /// 기본 키 여부. 바커 표기의 `#`
    #[serde(default, skip_serializing_if = "is_false")]
    #[ts(as = "Option<bool>", optional)]
    pub pk: bool,
    /// NULL 허용 여부. 바커 표기의 `o`(true) / `*`(false). 기본 키 컬럼은 항상 false로 본다
    #[serde(default = "default_true")]
    pub nullable: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    #[ts(as = "Option<bool>", optional)]
    pub unique: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    #[ts(as = "Option<bool>", optional)]
    pub auto_increment: bool,
    /// 기본값 식 그대로. 예: "CURRENT_TIMESTAMP", "'READY'"
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub default: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub comment: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS, JsonSchema)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Index {
    pub name: String,
    pub columns: Vec<String>,
    #[serde(default, skip_serializing_if = "is_false")]
    #[ts(as = "Option<bool>", optional)]
    pub unique: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS, JsonSchema)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TableOptions {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub engine: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub charset: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub collate: Option<String>,
}

/// 관계. `from`이 FK를 가진 자식 쪽, `to`가 참조되는 부모 쪽이다
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS, JsonSchema)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Relationship {
    pub from: RelationshipEnd,
    pub to: RelationshipEnd,
    pub cardinality: Cardinality,
    /// 식별 관계(FK가 자식 PK에 포함). 바커 표기의 UID 바
    #[serde(default, skip_serializing_if = "is_false")]
    #[ts(as = "Option<bool>", optional)]
    pub identifying: bool,
    /// 바커 선택성. 생략하면 from은 FK 컬럼의 NOT NULL 여부로, to는 optional로 정한다
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub optionality: Option<Optionality>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub on_delete: Option<ReferentialAction>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub on_update: Option<ReferentialAction>,
    /// 사용자가 옮긴 관계선 경로. 없으면 카드 위치에 따라 자동으로 그린다
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub route: Option<EdgeRoute>,
}

/// 사용자가 옮긴 관계선 모양.
/// - `from`/`to`: 선의 시작점(자식 카드)·끝점(부모 카드)이 붙는 카드 테두리 위치
/// - `x`/`y`: 꺾이는 구간의 위치 (캔버스 좌표). 세로 구간은 `x`, 가로 구간은 `y`를 쓴다.
///   카드 위치가 바뀌면 그리는 쪽에서 옮길 수 있는 범위로 맞춰 쓴다.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS, JsonSchema)]
#[ts(export)]
pub struct EdgeRoute {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub x: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub y: Option<f64>,
    /// 시작점(자식 카드 쪽). 없으면 FK 컬럼 줄의 왼쪽/오른쪽에 자동으로 붙는다
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub from: Option<EdgeAnchor>,
    /// 끝점(부모 카드 쪽). 없으면 참조 컬럼 줄의 왼쪽/오른쪽에 자동으로 붙는다
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub to: Option<EdgeAnchor>,
}

/// 관계선 끝이 붙는 카드 테두리 위치
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS, JsonSchema)]
#[ts(export)]
pub struct EdgeAnchor {
    pub side: AnchorSide,
    /// 변을 따라 잰 위치. 0이면 위쪽·왼쪽 끝, 1이면 아래쪽·오른쪽 끝
    pub offset: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS, JsonSchema)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum AnchorSide {
    Top,
    Right,
    Bottom,
    Left,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS, JsonSchema)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RelationshipEnd {
    pub table: String,
    pub columns: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS, JsonSchema)]
#[serde(rename_all = "kebab-case")]
#[ts(export)]
pub enum Cardinality {
    OneToOne,
    ManyToOne,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS, JsonSchema)]
#[ts(export)]
pub struct Optionality {
    pub from: Participation,
    pub to: Participation,
}

/// 바커 표기에서 관계선 절반의 모양: mandatory = 실선, optional = 점선
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS, JsonSchema)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum Participation {
    Mandatory,
    Optional,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS, JsonSchema)]
#[ts(export)]
pub enum ReferentialAction {
    #[serde(rename = "RESTRICT")]
    Restrict,
    #[serde(rename = "CASCADE")]
    Cascade,
    #[serde(rename = "SET NULL")]
    SetNull,
    #[serde(rename = "NO ACTION")]
    NoAction,
    #[serde(rename = "SET DEFAULT")]
    SetDefault,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS, JsonSchema)]
#[ts(export)]
pub struct Position {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS, JsonSchema)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ViewSettings {
    /// 엔티티·컬럼 이름을 논리명, 물리명, 둘 다 중 무엇으로 보일지
    pub name_mode: NameMode,
    /// 물리 보기에서 FK 컬럼을 카드에 보일지
    #[serde(default = "default_true")]
    pub show_fk_columns: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS, JsonSchema)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum NameMode {
    Logical,
    Physical,
    /// 논리명과 물리명을 함께
    Both,
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn repo_root() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..")
    }

    /// 외부 도구가 미리 검증할 수 있도록 JSON Schema를 파일로 내보낸다.
    #[test]
    fn export_json_schema() {
        let schema = schemars::schema_for!(ErdDocument);
        let json = serde_json::to_string_pretty(&schema).unwrap() + "\n";
        let path = repo_root().join("schema/erd-schema.v1.json");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, json).unwrap();
    }

    #[test]
    fn sample_fixture_is_valid() {
        let raw = std::fs::read_to_string(repo_root().join("fixtures/json/sample-shop.erd.json"))
            .unwrap();
        let doc: ErdDocument = serde_json::from_str(&raw).unwrap();
        assert_eq!(doc.format, Format::ErdSchema);
        assert_eq!(doc.version, 1);
        assert_eq!(doc.tables.len(), 7);
        assert_eq!(doc.relationships.len(), 7);

        // 관계가 가리키는 테이블·컬럼이 모두 실제로 있어야 한다
        for rel in &doc.relationships {
            for end in [&rel.from, &rel.to] {
                let table = doc
                    .tables
                    .iter()
                    .find(|t| t.name == end.table)
                    .unwrap_or_else(|| panic!("table {} not found", end.table));
                for col in &end.columns {
                    assert!(
                        table.columns.iter().any(|c| &c.name == col),
                        "column {}.{} not found",
                        end.table,
                        col
                    );
                }
            }
            assert_eq!(rel.from.columns.len(), rel.to.columns.len());
        }
    }

    #[test]
    fn minimal_document_uses_defaults() {
        let doc: ErdDocument = serde_json::from_str(
            r#"{"format":"erd-schema","version":1,"tables":[{"name":"t","columns":[{"name":"id","type":"INT","pk":true}]}]}"#,
        )
        .unwrap();
        assert_eq!(doc.dialect, Dialect::Mysql);
        assert!(doc.relationships.is_empty());
        let col = &doc.tables[0].columns[0];
        assert!(col.pk);
        assert!(
            col.nullable,
            "nullable은 생략하면 true이고, pk 보정은 가져오기 단계에서 한다"
        );
    }
}
