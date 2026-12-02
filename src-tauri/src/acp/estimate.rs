//! 진행률 계산용 추정치: 원문에 테이블이 몇 개인지, 지금까지 받은 답에 테이블이 몇 개 나왔는지.
//! 정확할 필요는 없고 진행 표시에만 쓴다. 결과 검증과는 관계없다.

use serde_json::Value;

use super::SourceKind;

/// 원문의 테이블 수. 셀 수 없으면 `None`
pub fn expected_tables(kind: SourceKind, text: &str) -> Option<u32> {
    let count = match kind {
        SourceKind::Sql => count_create_tables(text),
        SourceKind::Json => serde_json::from_str::<Value>(text)
            .map(|v| count_table_like_objects(&v))
            .unwrap_or(0),
    };
    (count > 0).then_some(count)
}

/// 원문의 `CREATE TABLE` 테이블 이름 (중복 제거, 나온 순서). 결과에서 빠진 테이블을 찾는 데 쓴다.
/// 따옴표·백틱과 스키마 접두어(`db.`)는 뗀다
pub fn sql_table_names(sql: &str) -> Vec<String> {
    let cleaned = strip_sql_comments(sql);
    let words: Vec<&str> = cleaned.split_whitespace().collect();
    let mut names: Vec<String> = Vec::new();
    let mut i = 0;
    while i < words.len() {
        if !words[i].eq_ignore_ascii_case("create") {
            i += 1;
            continue;
        }
        let mut j = i + 1;
        if words
            .get(j)
            .is_some_and(|w| w.eq_ignore_ascii_case("temporary"))
        {
            j += 1;
        }
        let Some(table_word) = words.get(j) else {
            break;
        };
        // "TABLE" 뒤에 이름이 바로 붙은 경우("TABLE`member`")는 드물어 다루지 않는다
        if !table_word.eq_ignore_ascii_case("table") {
            i += 1;
            continue;
        }
        j += 1;
        if words.get(j).is_some_and(|w| w.eq_ignore_ascii_case("if")) {
            j += 3; // IF NOT EXISTS
        }
        if let Some(raw) = words.get(j) {
            let raw = raw.split('(').next().unwrap_or("");
            let name = raw
                .rsplit('.')
                .next()
                .unwrap_or("")
                .trim_matches(|c| c == '`' || c == '"' || c == '\'' || c == ';');
            if !name.is_empty() && !names.iter().any(|n| n.eq_ignore_ascii_case(name)) {
                names.push(name.to_string());
            }
        }
        i = j + 1;
    }
    names
}

/// `CREATE [TEMPORARY] TABLE` 문 수. 주석 안의 것은 세지 않는다
fn count_create_tables(sql: &str) -> u32 {
    let cleaned = strip_sql_comments(sql).to_lowercase();
    let words: Vec<&str> = cleaned.split_whitespace().collect();
    let mut count = 0;
    for (i, word) in words.iter().enumerate() {
        if *word != "create" {
            continue;
        }
        let next = words.get(i + 1).copied();
        let after = words.get(i + 2).copied();
        if next.is_some_and(|w| w.starts_with("table"))
            || (next == Some("temporary") && after.is_some_and(|w| w.starts_with("table")))
        {
            count += 1;
        }
    }
    count
}

fn strip_sql_comments(sql: &str) -> String {
    let mut out = String::with_capacity(sql.len());
    let mut rest = sql;
    while !rest.is_empty() {
        if let Some(after) = rest.strip_prefix("--").or_else(|| rest.strip_prefix('#')) {
            rest = after.find('\n').map_or("", |i| &after[i..]);
        } else if let Some(after) = rest.strip_prefix("/*") {
            rest = after.find("*/").map_or("", |i| &after[i + 2..]);
        } else {
            let ch = rest.chars().next().unwrap_or(' ');
            out.push(ch);
            rest = &rest[ch.len_utf8()..];
        }
    }
    out
}

/// 컬럼 목록(`columns`/`fields`/`attributes`)을 가진 객체 수
fn count_table_like_objects(value: &Value) -> u32 {
    match value {
        Value::Object(map) => {
            let is_table = ["columns", "fields", "attributes"].iter().any(|k| {
                map.get(*k).is_some_and(|v| match v {
                    Value::Array(items) => items.iter().any(Value::is_object),
                    Value::Object(inner) => inner.values().any(Value::is_object),
                    _ => false,
                })
            });
            u32::from(is_table) + map.values().map(count_table_like_objects).sum::<u32>()
        }
        Value::Array(items) => items.iter().map(count_table_like_objects).sum(),
        _ => 0,
    }
}

/// 지금까지 받은 답(미완성 JSON)에 나온 테이블 수.
/// 테이블의 `"columns"`만 객체 배열이고, 인덱스·관계의 `"columns"`는 문자열 배열이다.
pub fn emitted_tables(reply: &str) -> u32 {
    let mut count = 0;
    let mut rest = reply;
    while let Some(i) = rest.find("\"columns\"") {
        rest = &rest[i + "\"columns\"".len()..];
        let after = rest.trim_start();
        let Some(after) = after.strip_prefix(':') else {
            continue;
        };
        let Some(after) = after.trim_start().strip_prefix('[') else {
            continue;
        };
        if after.trim_start().starts_with('{') {
            count += 1;
        }
    }
    count
}

#[cfg(test)]
mod tests {
    #[test]
    fn extracts_table_names_from_create_statements() {
        let sql = "-- CREATE TABLE ignored (id INT);\n\
            CREATE TABLE `member` (id INT);\n\
            create table if not exists shop.`orders`(id INT);\n\
            CREATE TEMPORARY TABLE tmp_x (id INT);\n\
            /* CREATE TABLE hidden (id INT) */\n\
            CREATE TABLE Member (id INT);";
        assert_eq!(
            super::sql_table_names(sql),
            vec!["member", "orders", "tmp_x"]
        );
    }

    use super::*;

    #[test]
    fn counts_create_table_statements_outside_comments() {
        let sql = "-- CREATE TABLE not_this (id INT);\n\
                   /* CREATE TABLE nor_this (id INT); */\n\
                   CREATE TABLE a (id INT);\n\
                   create   table IF NOT EXISTS `b` (id INT);\n\
                   CREATE TEMPORARY TABLE c (id INT);\n\
                   # CREATE TABLE hash_comment\n\
                   CREATE INDEX idx ON a (id);";
        assert_eq!(expected_tables(SourceKind::Sql, sql), Some(3));
        assert_eq!(expected_tables(SourceKind::Sql, "SELECT 1;"), None);
    }

    #[test]
    fn counts_table_like_objects_in_json() {
        let json = r#"{"db":{"tables":[
            {"name":"a","columns":[{"name":"id"}]},
            {"name":"b","fields":{"id":{"type":"int"}}},
            {"name":"idx","columns":["id"]}
        ]}}"#;
        assert_eq!(expected_tables(SourceKind::Json, json), Some(2));
        assert_eq!(expected_tables(SourceKind::Json, "not json"), None);
    }

    #[test]
    fn counts_tables_in_partial_reply() {
        let partial = r#"```json
{"format":"erd-schema","tables":[{"name":"a","columns":[{"name":"id"}],"indexes":[{"name":"i","columns":["id"]}]},{"name":"b","columns" : [ {"name":"x"}"#;
        assert_eq!(emitted_tables(partial), 2);
        let with_relationship = r#"{"tables":[{"name":"a","columns":[{"name":"id"}]}],"relationships":[{"from":{"table":"b","columns":["a_id"]}}]}"#;
        assert_eq!(emitted_tables(with_relationship), 1);
        assert_eq!(emitted_tables("thinking..."), 0);
    }
}
