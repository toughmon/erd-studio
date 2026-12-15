//! 에이전트가 보내는 편집 명령(한 줄에 JSON 하나)과 그 적용.
//!
//! 에이전트 대화(모델링 수정)에서는 문서 전체를 다시 받지 않고, 명령을 하나씩 받아
//! 그 자리에서 적용한다. 화면은 적용될 때마다 바뀐 문서를 받아 그려서 실시간으로 바뀌는 것을 본다.
//!
//! 명령은 신뢰하지 않는 입력이다. 문서 사본에 적용한 뒤 `validate`를 통과해야만 반영하고,
//! 실패하면 문서는 그대로 두고 이유를 돌려준다 (에이전트에게 고쳐 달라고 다시 보낸다).

use crate::i18n::{count, english, pick};
use serde::{Deserialize, Deserializer};

use crate::model::{
    Cardinality, Column, ErdDocument, HeaderColor, Index, Optionality, ReferentialAction,
    Relationship, RelationshipEnd, Table,
};
use crate::validate::{normalize, same_name, validate};

/// 필드가 없으면 `None`(그대로 둔다), `null`이면 `Some(None)`(지운다)
fn clearable<'de, D, T>(d: D) -> Result<Option<Option<T>>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(d).map(Some)
}

#[derive(Debug, Clone, Deserialize)]
#[serde(
    tag = "op",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum EditOp {
    AddTable {
        name: String,
        #[serde(default)]
        logical_name: Option<String>,
        #[serde(default)]
        comment: Option<String>,
        #[serde(default)]
        columns: Vec<Column>,
        #[serde(default)]
        color: Option<HeaderColor>,
    },
    UpdateTable {
        table: String,
        set: TablePatch,
    },
    DeleteTable {
        table: String,
    },
    AddColumn {
        table: String,
        column: Column,
        /// 이 컬럼 뒤에 넣는다
        #[serde(default)]
        after: Option<String>,
        /// 맨 앞에 넣는다
        #[serde(default)]
        first: bool,
    },
    UpdateColumn {
        table: String,
        column: String,
        set: ColumnPatch,
    },
    MoveColumn {
        table: String,
        column: String,
        #[serde(default)]
        after: Option<String>,
        #[serde(default)]
        first: bool,
    },
    DeleteColumn {
        table: String,
        column: String,
    },
    AddRelationship {
        from: RelationshipEnd,
        to: RelationshipEnd,
        #[serde(default)]
        cardinality: Option<Cardinality>,
        #[serde(default)]
        identifying: bool,
        #[serde(default)]
        optionality: Option<Optionality>,
        #[serde(default)]
        on_delete: Option<ReferentialAction>,
        #[serde(default)]
        on_update: Option<ReferentialAction>,
    },
    UpdateRelationship {
        /// 관계를 찾는 키: 자식 테이블과 FK 컬럼
        from: RelationshipEnd,
        set: RelationshipPatch,
    },
    DeleteRelationship {
        from: RelationshipEnd,
    },
    AddIndex {
        table: String,
        index: Index,
    },
    DeleteIndex {
        table: String,
        name: String,
    },
    /// 테이블 카드를 다른 테이블 옆으로 옮긴다 (에이전트는 좌표를 모르므로 상대 위치로)
    PlaceTable {
        table: String,
        near: String,
        side: PlaceSide,
    },
    /// 메모를 남긴다. `near`가 있으면 그 테이블 오른쪽에 둔다
    AddNote {
        text: String,
        #[serde(default)]
        near: Option<String>,
    },
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TablePatch {
    /// 물리명 변경. 관계·좌표도 함께 바뀐다
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default, deserialize_with = "clearable")]
    pub logical_name: Option<Option<String>>,
    #[serde(default, deserialize_with = "clearable")]
    pub comment: Option<Option<String>>,
    #[serde(default, deserialize_with = "clearable")]
    pub color: Option<Option<HeaderColor>>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ColumnPatch {
    /// 이름 변경. 관계·인덱스도 함께 바뀐다
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default, deserialize_with = "clearable")]
    pub logical_name: Option<Option<String>>,
    #[serde(default, rename = "type")]
    pub data_type: Option<String>,
    #[serde(default)]
    pub pk: Option<bool>,
    #[serde(default)]
    pub nullable: Option<bool>,
    #[serde(default)]
    pub unique: Option<bool>,
    #[serde(default)]
    pub auto_increment: Option<bool>,
    #[serde(default, deserialize_with = "clearable")]
    pub default: Option<Option<String>>,
    #[serde(default, deserialize_with = "clearable")]
    pub comment: Option<Option<String>>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RelationshipPatch {
    #[serde(default)]
    pub cardinality: Option<Cardinality>,
    #[serde(default)]
    pub identifying: Option<bool>,
    #[serde(default, deserialize_with = "clearable")]
    pub optionality: Option<Option<Optionality>>,
    #[serde(default, deserialize_with = "clearable")]
    pub on_delete: Option<Option<ReferentialAction>>,
    #[serde(default, deserialize_with = "clearable")]
    pub on_update: Option<Option<ReferentialAction>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlaceSide {
    Left,
    Right,
    Above,
    Below,
}

/// 카드 크기 (화면의 src/model/cardSize.ts와 맞춘다)
/// 카드 폭 어림값 (화면의 autoWidth와 같은 규칙, 끌어 정한 폭이 있으면 그 값)
fn card_width(doc: &ErdDocument, table: &Table) -> f64 {
    if let Some(width) = table.width {
        return width;
    }
    let text = |s: &str, size: f64, mono: bool| -> f64 {
        s.chars()
            .map(|c| {
                let wide = matches!(c as u32, 0x1100..=0x11ff | 0x2e80..=0xa4cf | 0xac00..=0xd7a3 | 0xf900..=0xfaff | 0xff00..=0xff60);
                if wide {
                    size * 0.95
                } else if mono {
                    size * 0.6
                } else {
                    size * 0.56
                }
            })
            .sum()
    };
    let mode = doc
        .view
        .as_ref()
        .map_or(crate::model::NameMode::Logical, |v| v.name_mode);
    let logical = mode != crate::model::NameMode::Physical;
    let both = mode == crate::model::NameMode::Both;
    let main = if logical {
        text(
            table.logical_name.as_deref().unwrap_or(&table.name),
            13.0,
            false,
        )
    } else {
        text(&table.name, 12.0, true)
    };
    let sub = match (&table.logical_name, logical) {
        (Some(_), true) => text(&table.name, 11.0, true) + 8.0,
        (Some(l), false) => text(l, 11.0, false) + 8.0,
        (None, _) => 0.0,
    };
    let mut width = 70.0 + main + sub;
    for col in &table.columns {
        let label = if logical {
            col.logical_name.as_deref().unwrap_or(&col.name)
        } else {
            &col.name
        };
        let physical = match (&col.logical_name, both) {
            (Some(_), true) => 6.0 + text(&col.name, 11.0, true),
            _ => 0.0,
        };
        let row = 46.0
            + text(label, 12.0, !logical)
            + physical
            + text(&col.data_type, 11.0, true).min(200.0)
            + 28.0;
        width = width.max(row);
    }
    width.clamp(200.0, if both { 560.0 } else { 480.0 }).round()
}
const CARD_HEADER: f64 = 36.0;
const CARD_ROW: f64 = 24.0;
/// 옆에 둘 때 띄우는 간격과 겹침을 피할 때 비키는 거리
const PLACE_GAP_X: f64 = 120.0;
const PLACE_GAP_Y: f64 = 80.0;
const PLACE_STEP: f64 = 40.0;
const NOTE_WIDTH: f64 = 220.0;
const NOTE_HEIGHT: f64 = 120.0;

fn card_height(table: &Table) -> f64 {
    CARD_HEADER + table.columns.len().max(1) as f64 * CARD_ROW + 4.0
}

/// (x, y, 너비, 높이) 상자가 문서의 다른 카드·메모와 겹치는지
fn overlaps_any(doc: &ErdDocument, skip: Option<&str>, b: (f64, f64, f64, f64)) -> bool {
    let hit = |x: f64, y: f64, w: f64, h: f64| {
        b.0 < x + w + 20.0 && x < b.0 + b.2 + 20.0 && b.1 < y + h + 20.0 && y < b.1 + b.3 + 20.0
    };
    doc.tables.iter().any(|t| {
        skip.is_none_or(|s| !same_name(&t.name, s))
            && doc
                .layout
                .get(&t.name)
                .is_some_and(|p| hit(p.x, p.y, card_width(doc, t), card_height(t)))
    }) || doc
        .notes
        .iter()
        .any(|n| hit(n.position.x, n.position.y, NOTE_WIDTH, NOTE_HEIGHT))
}

/// 명령 한 줄을 읽는다
pub fn parse(line: &str) -> Result<EditOp, String> {
    serde_json::from_str(line)
        .map_err(|e| tr!("명령 형식이 잘못됐습니다: {e}", "Malformed command: {e}"))
}

/// 명령을 적용한다. 성공하면 화면에 보일 한 줄 요약을, 실패하면 이유를 돌려준다.
/// 실패하면 문서는 바뀌지 않는다
pub fn apply(doc: &mut ErdDocument, op: &EditOp) -> Result<String, String> {
    let mut next = doc.clone();
    let summary = apply_unchecked(&mut next, op)?;
    let issues = validate(&next);
    if let Some(first) = issues.first() {
        let more = if issues.len() > 1 {
            tr!(" 외 {}건", " and {} more", issues.len() - 1)
        } else {
            String::new()
        };
        return Err(format!("{}: {}{more}", first.path, first.message));
    }
    normalize(&mut next);
    *doc = next;
    Ok(summary)
}

fn table_index(doc: &ErdDocument, name: &str) -> Result<usize, String> {
    doc.tables
        .iter()
        .position(|t| same_name(&t.name, name))
        .ok_or_else(|| tr!("없는 테이블입니다: {name}", "No such table: {name}"))
}

fn column_index(table: &Table, name: &str) -> Result<usize, String> {
    table
        .columns
        .iter()
        .position(|c| same_name(&c.name, name))
        .ok_or_else(|| {
            tr!(
                "{} 테이블에 없는 컬럼입니다: {name}",
                "Table {} has no column {name}",
                table.name
            )
        })
}

fn non_empty(value: Option<String>) -> Option<String> {
    value.filter(|v| !v.trim().is_empty())
}

fn same_columns(a: &[String], b: &[String]) -> bool {
    a.len() == b.len() && a.iter().all(|x| b.iter().any(|y| same_name(x, y)))
}

/// 자식 테이블·FK 컬럼으로 관계를 찾는다
fn relationship_index(doc: &ErdDocument, from: &RelationshipEnd) -> Result<usize, String> {
    let found: Vec<usize> = doc
        .relationships
        .iter()
        .enumerate()
        .filter(|(_, r)| {
            same_name(&r.from.table, &from.table) && same_columns(&r.from.columns, &from.columns)
        })
        .map(|(i, _)| i)
        .collect();
    match found.as_slice() {
        [i] => Ok(*i),
        [] => Err(tr!(
            "관계를 찾지 못했습니다: {}({})",
            "Relationship not found: {}({})",
            from.table,
            from.columns.join(", ")
        )),
        _ => Err(tr!(
            "같은 FK 컬럼을 쓰는 관계가 여러 개입니다: {}({})",
            "Several relationships use the same FK columns: {}({})",
            from.table,
            from.columns.join(", ")
        )),
    }
}

/// 컬럼을 넣을 위치
fn insert_position(
    table: &Table,
    after: Option<&str>,
    first: bool,
    default: usize,
) -> Result<usize, String> {
    if first {
        return Ok(0);
    }
    match after {
        Some(after) => column_index(table, after).map(|i| i + 1),
        None => Ok(default),
    }
}

fn end_label(end: &RelationshipEnd) -> String {
    format!("{}({})", end.table, end.columns.join(", "))
}

fn apply_unchecked(doc: &mut ErdDocument, op: &EditOp) -> Result<String, String> {
    match op {
        EditOp::AddTable {
            name,
            logical_name,
            comment,
            columns,
            color,
        } => {
            if doc.tables.iter().any(|t| same_name(&t.name, name)) {
                return Err(tr!(
                    "이미 있는 테이블입니다: {name}",
                    "The table already exists: {name}"
                ));
            }
            doc.tables.push(Table {
                name: name.trim().to_string(),
                logical_name: non_empty(logical_name.clone()),
                comment: non_empty(comment.clone()),
                columns: columns.clone(),
                indexes: Vec::new(),
                options: None,
                color: *color,
                width: None,
            });
            let n = columns.len();
            Ok(if english() {
                format!("+ table {name} ({})", count(n, "column"))
            } else {
                format!("+ 테이블 {name} (컬럼 {n}개)")
            })
        }

        EditOp::UpdateTable { table, set } => {
            let ti = table_index(doc, table)?;
            let old = doc.tables[ti].name.clone();
            let mut changed = Vec::new();
            if let Some(new_name) = set.name.as_deref().map(str::trim)
                && new_name != old
            {
                if new_name.is_empty() {
                    return Err(
                        pick("테이블 이름이 비어 있습니다", "The table name is empty").to_string(),
                    );
                }
                if doc
                    .tables
                    .iter()
                    .enumerate()
                    .any(|(i, t)| i != ti && same_name(&t.name, new_name))
                {
                    return Err(tr!(
                        "이미 있는 테이블입니다: {new_name}",
                        "The table already exists: {new_name}"
                    ));
                }
                rename_table(doc, ti, new_name);
                changed.push(tr!("이름 → {new_name}", "name → {new_name}"));
            }
            let t = &mut doc.tables[ti];
            if let Some(v) = &set.logical_name {
                t.logical_name = non_empty(v.clone());
                changed.push(pick("논리명", "logical name").to_string());
            }
            if let Some(v) = &set.comment {
                t.comment = non_empty(v.clone());
                changed.push(pick("설명", "description").to_string());
            }
            if let Some(v) = set.color {
                t.color = v;
                changed.push(pick("색", "color").to_string());
            }
            if changed.is_empty() {
                return Err(pick("바꿀 항목이 없습니다", "Nothing to change").to_string());
            }
            Ok(tr!(
                "~ 테이블 {old}: {}",
                "~ table {old}: {}",
                changed.join(", ")
            ))
        }

        EditOp::DeleteTable { table } => {
            let ti = table_index(doc, table)?;
            let name = doc.tables.remove(ti).name;
            let before = doc.relationships.len();
            doc.relationships
                .retain(|r| !same_name(&r.from.table, &name) && !same_name(&r.to.table, &name));
            doc.layout.remove(&name);
            let removed = before - doc.relationships.len();
            Ok(if removed > 0 {
                if english() {
                    format!("- table {name} (with {})", count(removed, "relationship"))
                } else {
                    format!("- 테이블 {name} (관계 {removed}개 함께)")
                }
            } else {
                tr!("- 테이블 {name}", "- table {name}")
            })
        }

        EditOp::AddColumn {
            table,
            column,
            after,
            first,
        } => {
            let ti = table_index(doc, table)?;
            let t = &mut doc.tables[ti];
            if t.columns.iter().any(|c| same_name(&c.name, &column.name)) {
                return Err(tr!(
                    "{} 테이블에 이미 있는 컬럼입니다: {}",
                    "Table {} already has column {}",
                    t.name,
                    column.name
                ));
            }
            let at = insert_position(t, after.as_deref(), *first, t.columns.len())?;
            let mut column = column.clone();
            column.name = column.name.trim().to_string();
            let label = tr!(
                "+ 컬럼 {}.{} {}",
                "+ column {}.{} {}",
                t.name,
                column.name,
                column.data_type
            );
            t.columns.insert(at, column);
            Ok(label)
        }

        EditOp::UpdateColumn { table, column, set } => {
            let ti = table_index(doc, table)?;
            let ci = column_index(&doc.tables[ti], column)?;
            let table_name = doc.tables[ti].name.clone();
            let old = doc.tables[ti].columns[ci].name.clone();
            let mut changed = Vec::new();
            if let Some(new_name) = set.name.as_deref().map(str::trim)
                && new_name != old
            {
                if new_name.is_empty() {
                    return Err(
                        pick("컬럼 이름이 비어 있습니다", "The column name is empty").to_string(),
                    );
                }
                if doc.tables[ti]
                    .columns
                    .iter()
                    .enumerate()
                    .any(|(i, c)| i != ci && same_name(&c.name, new_name))
                {
                    return Err(tr!(
                        "{table_name} 테이블에 이미 있는 컬럼입니다: {new_name}",
                        "Table {table_name} already has column {new_name}"
                    ));
                }
                rename_column(doc, ti, ci, new_name);
                changed.push(tr!("이름 → {new_name}", "name → {new_name}"));
            }
            let c = &mut doc.tables[ti].columns[ci];
            if let Some(v) = &set.logical_name {
                c.logical_name = non_empty(v.clone());
                changed.push(pick("논리명", "logical name").to_string());
            }
            if let Some(v) = &set.data_type {
                c.data_type = v.trim().to_string();
                changed.push(tr!("타입 {}", "type {}", c.data_type));
            }
            if let Some(v) = set.pk {
                c.pk = v;
                changed.push(if v { "PK" } else { pick("PK 해제", "not PK") }.to_string());
            }
            if let Some(v) = set.nullable {
                c.nullable = v;
                changed.push(
                    if v {
                        pick("NULL 허용", "NULL allowed")
                    } else {
                        "NOT NULL"
                    }
                    .to_string(),
                );
            }
            if let Some(v) = set.unique {
                c.unique = v;
                changed.push(
                    if v {
                        "UNIQUE"
                    } else {
                        pick("UNIQUE 해제", "not UNIQUE")
                    }
                    .to_string(),
                );
            }
            if let Some(v) = set.auto_increment {
                c.auto_increment = v;
                changed.push(
                    if v {
                        "AUTO_INCREMENT"
                    } else {
                        pick("AUTO_INCREMENT 해제", "no AUTO_INCREMENT")
                    }
                    .to_string(),
                );
            }
            if let Some(v) = &set.default {
                c.default = non_empty(v.clone());
                changed.push(pick("기본값", "default").to_string());
            }
            if let Some(v) = &set.comment {
                c.comment = non_empty(v.clone());
                changed.push(pick("설명", "description").to_string());
            }
            if changed.is_empty() {
                return Err(pick("바꿀 항목이 없습니다", "Nothing to change").to_string());
            }
            Ok(tr!(
                "~ 컬럼 {table_name}.{old}: {}",
                "~ column {table_name}.{old}: {}",
                changed.join(", ")
            ))
        }

        EditOp::MoveColumn {
            table,
            column,
            after,
            first,
        } => {
            let ti = table_index(doc, table)?;
            let t = &mut doc.tables[ti];
            let ci = column_index(t, column)?;
            if after.as_deref().is_some_and(|a| same_name(a, column)) {
                return Err(pick(
                    "자기 자신 뒤로는 옮길 수 없습니다",
                    "A column cannot be moved after itself",
                )
                .to_string());
            }
            let moved = t.columns.remove(ci);
            let at = match insert_position(t, after.as_deref(), *first, t.columns.len()) {
                Ok(at) => at,
                Err(e) => {
                    t.columns.insert(ci, moved);
                    return Err(e);
                }
            };
            let label = tr!(
                "~ 컬럼 순서 {}.{}",
                "~ column order {}.{}",
                t.name,
                moved.name
            );
            t.columns.insert(at, moved);
            Ok(label)
        }

        EditOp::DeleteColumn { table, column } => {
            let ti = table_index(doc, table)?;
            let ci = column_index(&doc.tables[ti], column)?;
            let t = &mut doc.tables[ti];
            let name = t.columns.remove(ci).name;
            let table_name = t.name.clone();
            for index in &mut t.indexes {
                index.columns.retain(|c| !same_name(c, &name));
            }
            t.indexes.retain(|i| !i.columns.is_empty());
            let uses = |end: &RelationshipEnd| {
                same_name(&end.table, &table_name)
                    && end.columns.iter().any(|c| same_name(c, &name))
            };
            let before = doc.relationships.len();
            doc.relationships.retain(|r| !uses(&r.from) && !uses(&r.to));
            let removed = before - doc.relationships.len();
            Ok(if removed > 0 {
                if english() {
                    format!(
                        "- column {table_name}.{name} (with {})",
                        count(removed, "relationship")
                    )
                } else {
                    format!("- 컬럼 {table_name}.{name} (관계 {removed}개 함께)")
                }
            } else {
                tr!("- 컬럼 {table_name}.{name}", "- column {table_name}.{name}")
            })
        }

        EditOp::AddRelationship {
            from,
            to,
            cardinality,
            identifying,
            optionality,
            on_delete,
            on_update,
        } => {
            if relationship_index(doc, from).is_ok() {
                return Err(tr!(
                    "이미 있는 관계입니다: {}",
                    "The relationship already exists: {}",
                    end_label(from)
                ));
            }
            doc.relationships.push(Relationship {
                from: from.clone(),
                to: to.clone(),
                cardinality: cardinality.unwrap_or(Cardinality::ManyToOne),
                identifying: *identifying,
                optionality: *optionality,
                on_delete: *on_delete,
                on_update: *on_update,
                route: None,
            });
            Ok(tr!(
                "+ 관계 {} → {}",
                "+ relationship {} → {}",
                end_label(from),
                end_label(to)
            ))
        }

        EditOp::UpdateRelationship { from, set } => {
            let ri = relationship_index(doc, from)?;
            let r = &mut doc.relationships[ri];
            let mut changed = Vec::new();
            if let Some(v) = set.cardinality {
                r.cardinality = v;
                changed.push(
                    match v {
                        Cardinality::OneToOne => "1:1",
                        Cardinality::ManyToOne => "N:1",
                    }
                    .to_string(),
                );
            }
            if let Some(v) = set.identifying {
                r.identifying = v;
                changed.push(
                    if v {
                        pick("식별", "identifying")
                    } else {
                        pick("비식별", "non-identifying")
                    }
                    .to_string(),
                );
            }
            if let Some(v) = set.optionality {
                r.optionality = v;
                changed.push(pick("선택성", "optionality").to_string());
            }
            if let Some(v) = set.on_delete {
                r.on_delete = v;
                changed.push("ON DELETE".to_string());
            }
            if let Some(v) = set.on_update {
                r.on_update = v;
                changed.push("ON UPDATE".to_string());
            }
            if changed.is_empty() {
                return Err(pick("바꿀 항목이 없습니다", "Nothing to change").to_string());
            }
            Ok(tr!(
                "~ 관계 {} → {}: {}",
                "~ relationship {} → {}: {}",
                end_label(&r.from),
                r.to.table,
                changed.join(", ")
            ))
        }

        EditOp::DeleteRelationship { from } => {
            let ri = relationship_index(doc, from)?;
            let r = doc.relationships.remove(ri);
            Ok(tr!(
                "- 관계 {} → {}",
                "- relationship {} → {}",
                end_label(&r.from),
                r.to.table
            ))
        }

        EditOp::AddIndex { table, index } => {
            let ti = table_index(doc, table)?;
            let t = &mut doc.tables[ti];
            if t.indexes.iter().any(|i| same_name(&i.name, &index.name)) {
                return Err(tr!(
                    "{} 테이블에 이미 있는 인덱스입니다: {}",
                    "Table {} already has index {}",
                    t.name,
                    index.name
                ));
            }
            t.indexes.push(index.clone());
            Ok(tr!(
                "+ {}인덱스 {}.{} ({})",
                "+ {}index {}.{} ({})",
                if index.unique {
                    pick("유니크 ", "unique ")
                } else {
                    ""
                },
                t.name,
                index.name,
                index.columns.join(", ")
            ))
        }

        EditOp::DeleteIndex { table, name } => {
            let ti = table_index(doc, table)?;
            let t = &mut doc.tables[ti];
            let ii = t
                .indexes
                .iter()
                .position(|i| same_name(&i.name, name))
                .ok_or_else(|| {
                    tr!(
                        "{} 테이블에 없는 인덱스입니다: {name}",
                        "Table {} has no index {name}",
                        t.name
                    )
                })?;
            let removed = t.indexes.remove(ii);
            Ok(tr!("- 인덱스 {}.{}", "- index {}.{}", t.name, removed.name))
        }
        EditOp::PlaceTable { table, near, side } => {
            let ti = table_index(doc, table)?;
            let ni = table_index(doc, near)?;
            if ti == ni {
                return Err(pick(
                    "자기 자신 옆에는 둘 수 없습니다",
                    "A table cannot be placed next to itself",
                )
                .to_string());
            }
            let near_name = doc.tables[ni].name.clone();
            let name = doc.tables[ti].name.clone();
            let anchor = *doc.layout.get(&near_name).ok_or_else(|| {
                tr!(
                    "{near_name} 테이블에 아직 자리가 없습니다",
                    "Table {near_name} has no position yet"
                )
            })?;
            let h = card_height(&doc.tables[ti]);
            let near_h = card_height(&doc.tables[ni]);
            let w = card_width(doc, &doc.tables[ti]);
            let near_w = card_width(doc, &doc.tables[ni]);
            let (mut x, mut y) = match side {
                PlaceSide::Right => (anchor.x + near_w + PLACE_GAP_X, anchor.y),
                PlaceSide::Left => (anchor.x - w - PLACE_GAP_X, anchor.y),
                PlaceSide::Below => (anchor.x, anchor.y + near_h + PLACE_GAP_Y),
                PlaceSide::Above => (anchor.x, anchor.y - h - PLACE_GAP_Y),
            };
            // 다른 카드와 겹치면 옆 방향(좌우면 아래, 위아래면 오른쪽)으로 비킨다
            for _ in 0..200 {
                if !overlaps_any(doc, Some(&name), (x, y, w, h)) {
                    break;
                }
                match side {
                    PlaceSide::Left | PlaceSide::Right => y += PLACE_STEP,
                    PlaceSide::Above | PlaceSide::Below => x += PLACE_STEP,
                }
            }
            doc.layout.insert(
                name.clone(),
                crate::model::Position {
                    x: x.round(),
                    y: y.round(),
                },
            );
            let (ko, en) = match side {
                PlaceSide::Right => ("오른쪽", "right of"),
                PlaceSide::Left => ("왼쪽", "left of"),
                PlaceSide::Above => ("위", "above"),
                PlaceSide::Below => ("아래", "below"),
            };
            Ok(if english() {
                format!("~ position {name}: {en} {near_name}")
            } else {
                format!("~ 위치 {name}: {near_name} {ko}")
            })
        }
        EditOp::AddNote { text, near } => {
            let text = text.trim();
            if text.is_empty() {
                return Err(pick("메모 내용이 비어 있습니다", "The note is empty").to_string());
            }
            let (x, mut y) = match near {
                Some(near) => {
                    let ni = table_index(doc, near)?;
                    let p = doc
                        .layout
                        .get(&doc.tables[ni].name)
                        .copied()
                        .unwrap_or(crate::model::Position { x: 0.0, y: 0.0 });
                    (p.x + card_width(doc, &doc.tables[ni]) + 40.0, p.y)
                }
                None => {
                    let right = doc
                        .tables
                        .iter()
                        .filter_map(|t| doc.layout.get(&t.name).map(|p| p.x + card_width(doc, t)))
                        .fold(0.0, f64::max);
                    let top = doc
                        .layout
                        .values()
                        .map(|p| p.y)
                        .fold(f64::INFINITY, f64::min);
                    (right + 80.0, if top.is_finite() { top } else { 0.0 })
                }
            };
            for _ in 0..200 {
                if !overlaps_any(doc, None, (x, y, NOTE_WIDTH, NOTE_HEIGHT)) {
                    break;
                }
                y += PLACE_STEP;
            }
            let mut n = doc.notes.len() + 1;
            while doc.notes.iter().any(|note| note.id == format!("note-{n}")) {
                n += 1;
            }
            doc.notes.push(crate::model::Note {
                id: format!("note-{n}"),
                text: text.to_string(),
                position: crate::model::Position {
                    x: x.round(),
                    y: y.round(),
                },
                width: None,
                height: None,
            });
            let preview: String = text.chars().take(24).collect();
            let preview = if text.chars().count() > 24 {
                format!("{preview}…")
            } else {
                preview
            };
            Ok(tr!("+ 메모 \"{preview}\"", "+ note \"{preview}\""))
        }
    }
}

/// 테이블 이름을 바꾸고 관계 끝·좌표도 따라 바꾼다
fn rename_table(doc: &mut ErdDocument, ti: usize, new_name: &str) {
    let old = std::mem::replace(&mut doc.tables[ti].name, new_name.to_string());
    for r in &mut doc.relationships {
        for end in [&mut r.from, &mut r.to] {
            if same_name(&end.table, &old) {
                end.table = new_name.to_string();
            }
        }
    }
    if let Some(position) = doc.layout.remove(&old) {
        doc.layout.insert(new_name.to_string(), position);
    }
}

/// 컬럼 이름을 바꾸고 그 컬럼을 쓰는 관계 끝·인덱스도 따라 바꾼다
fn rename_column(doc: &mut ErdDocument, ti: usize, ci: usize, new_name: &str) {
    let table = doc.tables[ti].name.clone();
    let old = std::mem::replace(&mut doc.tables[ti].columns[ci].name, new_name.to_string());
    for index in &mut doc.tables[ti].indexes {
        for c in &mut index.columns {
            if same_name(c, &old) {
                *c = new_name.to_string();
            }
        }
    }
    for r in &mut doc.relationships {
        for end in [&mut r.from, &mut r.to] {
            if same_name(&end.table, &table) {
                for c in &mut end.columns {
                    if same_name(c, &old) {
                        *c = new_name.to_string();
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Position;

    fn doc() -> ErdDocument {
        let mut doc: ErdDocument = serde_json::from_str(
            r#"{"format":"erd-schema","version":1,"tables":[
              {"name":"member","columns":[{"name":"member_id","type":"BIGINT","pk":true,"nullable":false},{"name":"email","type":"VARCHAR(255)"}],
               "indexes":[{"name":"ux_email","columns":["email"],"unique":true}]},
              {"name":"orders","columns":[{"name":"order_id","type":"BIGINT","pk":true,"nullable":false},{"name":"member_id","type":"BIGINT","nullable":false}]}
            ],"relationships":[
              {"from":{"table":"orders","columns":["member_id"]},"to":{"table":"member","columns":["member_id"]},"cardinality":"many-to-one"}
            ]}"#,
        )
        .unwrap();
        doc.layout
            .insert("member".to_string(), Position { x: 1.0, y: 2.0 });
        doc
    }

    fn run(doc: &mut ErdDocument, line: &str) -> Result<String, String> {
        apply(doc, &parse(line)?)
    }

    #[test]
    fn adds_a_table_and_relates_it() {
        let mut d = doc();
        run(
            &mut d,
            r#"{"op":"add_table","name":"coupon","logicalName":"쿠폰","columns":[{"name":"coupon_id","type":"BIGINT","pk":true},{"name":"member_id","type":"BIGINT","nullable":false}]}"#,
        )
        .unwrap();
        run(
            &mut d,
            r#"{"op":"add_relationship","from":{"table":"coupon","columns":["member_id"]},"to":{"table":"MEMBER","columns":["MEMBER_ID"]}}"#,
        )
        .unwrap();
        let coupon = d.tables.iter().find(|t| t.name == "coupon").unwrap();
        assert!(!coupon.columns[0].nullable, "PK는 NOT NULL로 맞춘다");
        let rel = d.relationships.last().unwrap();
        assert_eq!(rel.to.table, "member", "이름은 정의된 대로 맞춘다");
        assert_eq!(rel.cardinality, Cardinality::ManyToOne);
    }

    #[test]
    fn rejects_invalid_ops_without_changing_the_document() {
        let mut d = doc();
        let before = d.clone();
        // 없는 컬럼을 가리키는 관계
        assert!(
            run(
                &mut d,
                r#"{"op":"add_relationship","from":{"table":"orders","columns":["nope"]},"to":{"table":"member","columns":["member_id"]}}"#
            )
            .is_err()
        );
        // 중복 테이블
        assert!(run(&mut d, r#"{"op":"add_table","name":"MEMBER"}"#).is_err());
        // 모르는 필드
        assert!(
            run(
                &mut d,
                r#"{"op":"delete_table","table":"member","force":true}"#
            )
            .is_err()
        );
        // 모르는 명령
        assert!(run(&mut d, r#"{"op":"drop_database"}"#).is_err());
        assert_eq!(d, before);
    }

    #[test]
    fn renames_follow_relationships_indexes_and_layout() {
        let mut d = doc();
        run(
            &mut d,
            r#"{"op":"update_table","table":"member","set":{"name":"users","comment":"회원"}}"#,
        )
        .unwrap();
        assert_eq!(d.relationships[0].to.table, "users");
        assert!(d.layout.contains_key("users") && !d.layout.contains_key("member"));

        run(
            &mut d,
            r#"{"op":"update_column","table":"users","column":"member_id","set":{"name":"user_id"}}"#,
        )
        .unwrap();
        assert_eq!(d.relationships[0].to.columns, vec!["user_id".to_string()]);
        run(
            &mut d,
            r#"{"op":"update_column","table":"users","column":"email","set":{"name":"mail","type":"VARCHAR(320)","default":null}}"#,
        )
        .unwrap();
        assert_eq!(d.tables[0].indexes[0].columns, vec!["mail".to_string()]);
        assert_eq!(d.tables[0].columns[1].data_type, "VARCHAR(320)");
    }

    #[test]
    fn null_clears_and_absent_keeps() {
        let mut d = doc();
        run(
            &mut d,
            r#"{"op":"update_table","table":"member","set":{"logicalName":"회원","comment":"설명"}}"#,
        )
        .unwrap();
        run(
            &mut d,
            r#"{"op":"update_table","table":"member","set":{"comment":null}}"#,
        )
        .unwrap();
        assert_eq!(d.tables[0].logical_name.as_deref(), Some("회원"));
        assert_eq!(d.tables[0].comment, None);
    }

    #[test]
    fn deleting_cascades_to_relationships_and_indexes() {
        let mut d = doc();
        let summary = run(
            &mut d,
            r#"{"op":"delete_column","table":"member","column":"member_id"}"#,
        )
        .unwrap();
        assert!(summary.contains("관계 1개"), "{summary}");
        assert!(d.relationships.is_empty());

        let mut d = doc();
        run(
            &mut d,
            r#"{"op":"delete_column","table":"member","column":"email"}"#,
        )
        .unwrap();
        assert!(d.tables[0].indexes.is_empty(), "빈 인덱스는 지운다");

        let mut d = doc();
        run(&mut d, r#"{"op":"delete_table","table":"member"}"#).unwrap();
        assert!(d.relationships.is_empty());
        assert!(d.layout.is_empty());
        assert_eq!(
            d.tables[0].columns.len(),
            2,
            "자식의 FK 컬럼은 남는다 (화면에서 지울 때와 같다)"
        );
    }

    #[test]
    fn places_and_moves_columns() {
        let mut d = doc();
        run(
            &mut d,
            r#"{"op":"add_column","table":"member","column":{"name":"name","type":"VARCHAR(50)"},"after":"member_id"}"#,
        )
        .unwrap();
        run(
            &mut d,
            r#"{"op":"add_column","table":"member","column":{"name":"seq","type":"INT"},"first":true}"#,
        )
        .unwrap();
        let names = |d: &ErdDocument| -> Vec<String> {
            d.tables[0].columns.iter().map(|c| c.name.clone()).collect()
        };
        assert_eq!(names(&d), ["seq", "member_id", "name", "email"]);
        run(
            &mut d,
            r#"{"op":"move_column","table":"member","column":"seq","after":"email"}"#,
        )
        .unwrap();
        assert_eq!(names(&d), ["member_id", "name", "email", "seq"]);
        assert!(
            run(
                &mut d,
                r#"{"op":"move_column","table":"member","column":"seq","after":"nope"}"#
            )
            .is_err()
        );
        assert_eq!(names(&d), ["member_id", "name", "email", "seq"]);
    }

    #[test]
    fn updates_and_deletes_relationships_by_child_columns() {
        let mut d = doc();
        run(
            &mut d,
            r#"{"op":"update_relationship","from":{"table":"ORDERS","columns":["member_id"]},"set":{"identifying":true,"onDelete":"CASCADE"}}"#,
        )
        .unwrap();
        assert!(d.relationships[0].identifying);
        assert_eq!(
            d.relationships[0].on_delete,
            Some(ReferentialAction::Cascade)
        );
        run(
            &mut d,
            r#"{"op":"update_relationship","from":{"table":"orders","columns":["member_id"]},"set":{"onDelete":null}}"#,
        )
        .unwrap();
        assert_eq!(d.relationships[0].on_delete, None);
        assert!(
            run(
                &mut d,
                r#"{"op":"add_relationship","from":{"table":"orders","columns":["member_id"]},"to":{"table":"member","columns":["member_id"]}}"#
            )
            .is_err(),
            "같은 FK의 관계는 하나만"
        );
        run(
            &mut d,
            r#"{"op":"delete_relationship","from":{"table":"orders","columns":["member_id"]}}"#,
        )
        .unwrap();
        assert!(d.relationships.is_empty());
    }

    #[test]
    fn adds_and_deletes_indexes() {
        let mut d = doc();
        run(
            &mut d,
            r#"{"op":"add_index","table":"orders","index":{"name":"ix_member","columns":["member_id"]}}"#,
        )
        .unwrap();
        assert!(
            run(
                &mut d,
                r#"{"op":"add_index","table":"orders","index":{"name":"ix_bad","columns":["nope"]}}"#
            )
            .is_err()
        );
        run(
            &mut d,
            r#"{"op":"delete_index","table":"orders","name":"IX_MEMBER"}"#,
        )
        .unwrap();
        assert!(d.tables[1].indexes.is_empty());
    }
}

#[cfg(test)]
mod placement_tests {
    use super::*;

    fn shop() -> ErdDocument {
        let json = std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../fixtures/json/sample-shop.erd.json"
        ))
        .unwrap();
        let mut doc: ErdDocument = serde_json::from_str(&json).unwrap();
        // 예제에는 좌표가 없으므로 한 줄로 늘어놓는다
        for (i, t) in doc.tables.iter().enumerate() {
            doc.layout.insert(
                t.name.clone(),
                crate::model::Position {
                    x: i as f64 * 400.0,
                    y: 0.0,
                },
            );
        }
        doc
    }

    fn run(doc: &mut ErdDocument, line: &str) -> Result<String, String> {
        apply(doc, &parse(line)?)
    }

    #[test]
    fn place_table_puts_the_card_beside_another_without_overlap() {
        let mut doc = shop();
        let member = doc.layout["member"];
        run(
            &mut doc,
            r#"{"op":"place_table","table":"payment","near":"member","side":"below"}"#,
        )
        .unwrap();
        let p = doc.layout["payment"];
        assert_eq!(p.x, member.x);
        assert!(p.y > member.y + 100.0);

        // 오른쪽 자리에는 다른 카드(category)가 있어 아래로 비킨다
        run(
            &mut doc,
            r#"{"op":"place_table","table":"delivery","near":"member","side":"right"}"#,
        )
        .unwrap();
        let d = doc.layout["delivery"];
        assert!(d.y > member.y, "겹치지 않게 아래로 내려야 한다: {d:?}");

        assert!(
            run(
                &mut doc,
                r#"{"op":"place_table","table":"member","near":"member","side":"left"}"#
            )
            .is_err()
        );
    }

    #[test]
    fn add_note_beside_a_table() {
        let mut doc = shop();
        let summary = run(
            &mut doc,
            r#"{"op":"add_note","text":"회원 탈퇴 정책 확인 필요","near":"member"}"#,
        )
        .unwrap();
        assert!(summary.starts_with("+ 메모"), "{summary}");
        let note = doc.notes.last().unwrap();
        assert_eq!(note.text, "회원 탈퇴 정책 확인 필요");
        assert!(note.position.x > doc.layout["member"].x);
        assert!(run(&mut doc, r#"{"op":"add_note","text":"  "}"#).is_err());
    }
}
