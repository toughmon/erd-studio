//! 화면 언어를 영어로 바꾸면 Rust가 만드는 문구(오류·검증·에이전트 변경 내역)가 영어로 나오는지.
//! 언어는 전역 값이라, 다른 테스트와 섞이지 않게 별도 테스트 바이너리(이 파일)에서만 바꾼다.

use erd_studio_lib::acp::ops;
use erd_studio_lib::error::AppError;
use erd_studio_lib::i18n;
use erd_studio_lib::model::ErdDocument;
use erd_studio_lib::validate::validate;

fn hangul(text: &str) -> bool {
    text.chars().any(|c| ('가'..='힣').contains(&c))
}

fn sample() -> ErdDocument {
    let json = std::fs::read_to_string("../fixtures/json/sample-shop.erd.json").unwrap();
    serde_json::from_str(&json).unwrap()
}

/// 영어로 바꾼 뒤 문구들을 모아 확인하고, 한국어로 되돌려 같은 문구가 한국어인지도 본다
#[test]
fn messages_follow_the_screen_language() {
    let collect = || {
        let mut out = vec![
            AppError::AgentAuth.to_string(),
            AppError::Busy.to_string(),
            AppError::FileTooLarge { size: 10, limit: 5 }.to_string(),
            AppError::AgentTool("Bash".into()).to_string(),
            AppError::Invalid(vec![]).to_string(),
        ];
        // 검증 메시지
        let mut doc = sample();
        doc.tables[1].name = doc.tables[0].name.clone();
        doc.tables[2].columns[0].data_type = String::new();
        out.extend(validate(&doc).into_iter().map(|i| i.message));
        // 에이전트 변경 내역과 실패 이유
        let mut doc = sample();
        for line in [
            r#"{"op":"add_table","name":"coupon","columns":[{"name":"coupon_id","type":"BIGINT","pk":true}]}"#,
            r#"{"op":"update_column","table":"member","column":"email","set":{"nullable":true,"comment":"x"}}"#,
            r#"{"op":"delete_table","table":"coupon"}"#,
            r#"{"op":"delete_table","table":"nope"}"#,
        ] {
            let op = ops::parse(line).unwrap();
            out.push(match ops::apply(&mut doc, &op) {
                Ok(summary) | Err(summary) => summary,
            });
        }
        out.push(ops::parse("{").unwrap_err());
        out.push(
            AppError::Invalid(validate(&ErdDocument {
                tables: vec![],
                ..sample()
            }))
            .to_string(),
        );
        out
    };

    assert!(i18n::set_english(true));
    let english = collect();
    let korean_left: Vec<_> = english.iter().filter(|m| hangul(m)).collect();
    assert!(
        korean_left.is_empty(),
        "영어 화면에 한글 문구: {korean_left:#?}"
    );
    assert!(
        english.contains(&"+ table coupon (1 column)".to_string()),
        "{english:#?}"
    );
    assert!(
        english.iter().any(|m| m.contains("Duplicate table name")),
        "{english:#?}"
    );
    for message in &english {
        println!("{message}");
    }

    assert!(i18n::set_english(false));
    let korean = collect();
    assert_eq!(korean.len(), english.len());
    assert!(korean.iter().all(|m| hangul(m)), "{korean:#?}");
}
