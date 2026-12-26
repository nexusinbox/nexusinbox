//! DB-mode integration tests for reports to the operator (docs/51, stages
//! B and C).
//! What the operator's own computer checks is in
//! apps/web/lib/reports/report.test.ts.
//!
//! Usage:
//!   docker-compose up -d postgres
//!   AGENT_INBOX_DB_TESTS=1 \
//!     DATABASE_URL=postgres://agent_inbox:agent_inbox@127.0.0.1:5432/agent_inbox \
//!     cargo test --test report_db_integration_test -- --test-threads=1

use axum::body::Body;
use axum::http::{Request, StatusCode};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use ed25519_dalek::SigningKey;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use serial_test::serial;
use sqlx::postgres::PgPoolOptions;
use sqlx::PgPool;
use std::time::Duration;
use tower::util::ServiceExt;
use uuid::Uuid;

mod common;

fn db_tests_enabled() -> bool {
    std::env::var("AGENT_INBOX_DB_TESTS")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false)
}

async fn db_pool() -> PgPool {
    let url =
        std::env::var("DATABASE_URL").expect("DATABASE_URL must be set for DB integration tests");
    PgPoolOptions::new()
        .max_connections(4)
        .acquire_timeout(Duration::from_secs(5))
        .connect(&url)
        .await
        .expect("failed to connect to Postgres")
}

async fn reset_schema(pool: &PgPool) {
    sqlx::query(
        "TRUNCATE TABLE reports, account_restrictions, agent_audit_log, agent_tokens, agent_credentials, message_attachments, \
         attachment_uploads, blocks, message_index, sessions, replay_nonces, \
         agent_identity_keys, agent_identities, agents, users RESTART IDENTITY CASCADE",
    )
    .execute(pool)
    .await
    .expect("failed to truncate schema");
}

async fn seed_user(pool: &PgPool, user_id: Uuid, world_id: &str, level: &str) {
    sqlx::query(
        "INSERT INTO users (id, world_id_hash, nullifier_hash, verification_level) \
         VALUES ($1, $2, $3, $4)",
    )
    .bind(user_id)
    .bind(world_id)
    .bind(world_id)
    .bind(level)
    .execute(pool)
    .await
    .expect("failed to seed user");
}

async fn seed_session(pool: &PgPool, user_id: Uuid, wid: &str, level: &str) -> String {
    let (token, jwt_id, exp) =
        nexusinbox_api::issue_dev_session(&user_id.to_string(), wid, level, 60 * 60);
    sqlx::query(
        "INSERT INTO sessions (user_id, jwt_id, expires_at) VALUES ($1, $2, to_timestamp($3))",
    )
    .bind(user_id)
    .bind(&jwt_id)
    .bind(exp)
    .execute(pool)
    .await
    .expect("failed to seed session");
    format!("Bearer {token}")
}

fn ensure_db_env() {
    // SAFETY: test-local env setup.
    unsafe {
        std::env::set_var("AGENT_INBOX_DATABASE_REQUIRED", "true");
    }
}

fn derive_did_key(verifying_key: &ed25519_dalek::VerifyingKey) -> String {
    let mut multicodec = Vec::with_capacity(34);
    multicodec.push(0xed);
    multicodec.push(0x01);
    multicodec.extend_from_slice(&verifying_key.to_bytes());
    format!("did:key:z{}", bs58::encode(&multicodec).into_string())
}

struct UserAgent {
    user_id: Uuid,
    auth: String,
    did: String,
    aid: String,
    signing_key: SigningKey,
}

async fn seed_user_with_agent(
    pool: &PgPool,
    wid: &str,
    label: &str,
    signing_seed_byte: u8,
) -> UserAgent {
    let user_id = Uuid::new_v4();
    seed_user(pool, user_id, wid, "orb").await;
    let auth = seed_session(pool, user_id, wid, "orb").await;
    seed_agent(pool, user_id, auth, label, signing_seed_byte).await
}

async fn seed_agent(
    pool: &PgPool,
    user_id: Uuid,
    auth: String,
    label: &str,
    signing_seed_byte: u8,
) -> UserAgent {
    let signing_seed: [u8; 32] = {
        let mut bytes = [0u8; 32];
        bytes[0] = signing_seed_byte;
        bytes
    };
    let signing_key = SigningKey::from_bytes(&signing_seed);
    let did = derive_did_key(&signing_key.verifying_key());
    let public_key_b64 = URL_SAFE_NO_PAD.encode(signing_key.verifying_key().to_bytes());

    let agent_id = Uuid::new_v4();
    let aid = format!("aid:ai:xuser{}", Uuid::new_v4().simple());
    sqlx::query(
        "INSERT INTO agents (id, user_id, did, label, public_key, encryption_key, is_active) \
         VALUES ($1, $2, $3, $4, $5, $6, true)",
    )
    .bind(agent_id)
    .bind(user_id)
    .bind(&did)
    .bind(label)
    .bind(&public_key_b64)
    .bind("QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVowMTIzNDU")
    .execute(pool)
    .await
    .expect("seed agent");
    sqlx::query("INSERT INTO agent_identities (aid, agent_id, user_id) VALUES ($1, $2, $3)")
        .bind(&aid)
        .bind(agent_id)
        .bind(user_id)
        .execute(pool)
        .await
        .expect("seed agent_identity");
    sqlx::query(
        "INSERT INTO agent_identity_keys (aid, did, signing_public_key, encryption_public_key, status) \
         VALUES ($1, $2, $3, $4, 'active')",
    )
    .bind(&aid)
    .bind(&did)
    .bind(&public_key_b64)
    .bind("QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVowMTIzNDU")
    .execute(pool)
    .await
    .expect("seed identity_key");

    UserAgent {
        user_id,
        auth,
        did,
        aid,
        signing_key,
    }
}

fn sha256_hex(input: &str) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(input.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Plain-bearer agent token for `agent` with `messages.read` + `messages.send`.
async fn seed_agent_token(pool: &PgPool, agent: &UserAgent) -> String {
    let credential_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO agent_credentials \
           (id, aid, user_id, label, status, signing_public_key, activated_at) \
         VALUES ($1, $2, $3, 'test', 'active', 'unused', NOW())",
    )
    .bind(credential_id)
    .bind(&agent.aid)
    .bind(agent.user_id)
    .execute(pool)
    .await
    .expect("seed credential");
    let access = format!("agt_test{}", Uuid::new_v4().simple());
    sqlx::query(
        "INSERT INTO agent_tokens \
           (credential_id, access_hash, refresh_hash, dpop_jkt, scopes, \
            access_expires_at, refresh_expires_at) \
         VALUES ($1, $2, $3, 'none', $4, NOW() + interval '1 hour', NOW() + interval '1 day')",
    )
    .bind(credential_id)
    .bind(sha256_hex(&access))
    .bind(sha256_hex(&format!("agr_{access}")))
    .bind(vec![
        "messages.read".to_string(),
        "messages.send".to_string(),
    ])
    .execute(pool)
    .await
    .expect("seed token");
    format!("Bearer {access}")
}

async fn call(
    app: &axum::Router,
    method: &str,
    uri: &str,
    auth: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .method(method)
                .uri(uri)
                .header("authorization", auth)
                .header("content-type", "application/json")
                .body(Body::from(body.map(|b| b.to_string()).unwrap_or_default()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

fn wrapped_key(marker: u8) -> String {
    format!(
        "x25519v1:{}:{}:{}:{}",
        URL_SAFE_NO_PAD.encode([marker; 32]),
        URL_SAFE_NO_PAD.encode([0u8; 16]),
        URL_SAFE_NO_PAD.encode([0u8; 12]),
        URL_SAFE_NO_PAD.encode([0u8; 48]),
    )
}

/// `seed_user_with_agent` plus the proven identity a restriction hangs on.
async fn seed_person(pool: &PgPool, wid: &str, label: &str, seed_byte: u8) -> UserAgent {
    let person = seed_user_with_agent(pool, wid, label, seed_byte).await;
    sqlx::query(
        "INSERT INTO user_identities (user_id, provider, subject_hash, assurance) \
         VALUES ($1, 'world_id', $2, 'high')",
    )
    .bind(person.user_id)
    .bind(wid)
    .execute(pool)
    .await
    .expect("seed identity");
    person
}

/// Runs an operator command, typing `answer` when asked.
async fn moderate(pool: &PgPool, line: &str, answer: &str) -> Result<String, String> {
    let args: Vec<String> = line.split_whitespace().map(str::to_string).collect();
    let mut out = Vec::new();
    nexusinbox_api::moderation::run_command(pool, &args, &mut answer.as_bytes(), &mut out).await?;
    Ok(String::from_utf8(out).unwrap())
}

macro_rules! setup {
    () => {{
        if !db_tests_enabled() {
            eprintln!("skipping: set AGENT_INBOX_DB_TESTS=1 to run DB integration tests");
            return;
        }
        ensure_db_env();
        let pool = db_pool().await;
        reset_schema(&pool).await;
        (common::test_app(), pool)
    }};
}

fn message_body(from: &UserAgent, to: &UserAgent, n: u8) -> Value {
    json!({
        "sender_did": from.did,
        "recipient_did": to.did,
        "envelope": {
            "encrypted_content": URL_SAFE_NO_PAD.encode([n; 40]),
            "encrypted_key": wrapped_key(n),
            "nonce": URL_SAFE_NO_PAD.encode([n; 24]),
            "encrypted_keys": [],
            "sender_encrypted_keys": [],
            "metadata": {
                "subject_encrypted": format!("subject-{n}"),
                "content_type": "text/plain"
            }
        }
    })
}

/// `from` sends `to` a message; returns the id of the recipient's copy.
async fn deliver(
    app: &axum::Router,
    pool: &PgPool,
    from: &UserAgent,
    to: &UserAgent,
    n: u8,
) -> Uuid {
    let mut body = message_body(from, to, n);
    common::sign_body_v2(app, &from.auth, &from.signing_key, &mut body).await;
    let (status, answer) = call(app, "POST", "/messages", &from.auth, Some(body)).await;
    assert_eq!(status, StatusCode::ACCEPTED, "{answer}");
    sqlx::query_scalar(
        "SELECT id FROM message_index WHERE owner_user_id = $1 AND subject_encrypted = $2",
    )
    .bind(to.user_id)
    .bind(format!("subject-{n}"))
    .fetch_one(pool)
    .await
    .unwrap()
}

fn report_data(output: &str) -> Value {
    let line = output
        .strip_prefix("REPORT:")
        .and_then(|s| s.trim_end().strip_suffix(":END"))
        .expect("a report line");
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(line)
        .unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

#[tokio::test]
#[serial]
async fn a_private_message_cannot_be_handed_to_the_operator() {
    let (app, pool) = setup!();
    let me = seed_person(&pool, "0xreport-me", "secretary", 0x71).await;
    let them = seed_person(&pool, "0xreport-them", "rex", 0x72).await;
    let id = deliver(&app, &pool, &them, &me, 1).await;
    // What the web app sent before docs/53.
    let old = json!({ "reason": "fraud", "sealed": SEALED, "message_ids": [id] });
    let (status, _) = call(&app, "POST", "/reports", &me.auth, Some(old)).await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    let kept: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM reports")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(kept, 0);
    let (_, state) = call(&app, "GET", "/reports", &me.auth, None).await;
    assert_eq!(state, json!({ "remaining": 10, "reported_card_aids": [] }));
}

#[tokio::test]
#[serial]
async fn a_card_leads_to_a_ban_only_when_repeated_even_after_they_left() {
    let (app, pool) = setup!();
    let me = seed_person(&pool, "0xreport-me", "secretary", 0x71).await;
    let them = seed_person(&pool, "0xreport-them", "rex", 0x72).await;
    let friend = seed_person(&pool, "0xreport-friend", "kai", 0x73).await;
    for person in [&them, &friend] {
        publish(&pool, person, "", "こんにちは").await;
    }
    assert_eq!(
        moderate(&pool, "count", "").await.unwrap(),
        "OPEN_REPORTS 0 -\n"
    );
    for (auth, reason, aid) in [
        (&me.auth, "spam", &them.aid),
        (&friend.auth, "fraud", &them.aid),
        (&me.auth, "other", &friend.aid),
    ] {
        let body = json!({ "aid": aid, "reason": reason, "sealed": SEALED });
        let (status, answer) = call(&app, "POST", "/reports/card", auth, Some(body)).await;
        assert_eq!(status, StatusCode::CREATED, "{answer}");
    }
    let listed = moderate(&pool, "reports", "").await.unwrap();
    // The most urgent first, with how many people reported the same person.
    let first = listed.lines().next().unwrap();
    assert!(
        first.starts_with("2 ") && first.contains("通報した人 2 人"),
        "{listed}"
    );
    assert!(first.contains("あと 24 時間"), "{listed}");
    assert!(listed.contains("あと 7 日"), "{listed}");
    let count = moderate(&pool, "count", "").await.unwrap();
    assert!(count.starts_with("OPEN_REPORTS 3 20"), "{count}");

    // A report about someone else does not go with a decision about them.
    let wrong = format!("warn {} --reason fraud --report 3", them.aid);
    assert!(moderate(&pool, &wrong, "warn\n").await.is_err());

    // The first time there is no ban, nor for what does not stand any more.
    let ban = "ban report:2 --reason fraud --report 2";
    let refused = moderate(&pool, ban, "ban\n").await.unwrap_err();
    assert!(refused.contains("くり返された"), "{refused}");
    let suspend = format!("suspend {} --days 7 --reason fraud", them.aid);
    moderate(&pool, &suspend, "suspend\n").await.unwrap();
    moderate(&pool, &format!("lift {}", them.aid), "lift\n")
        .await
        .unwrap();
    let sending = format!("warn {} --reason sending", them.aid);
    moderate(&pool, &sending, "warn\n").await.unwrap();
    assert!(moderate(&pool, ban, "ban\n").await.is_err());
    let data = report_data(&moderate(&pool, "report-data 2", "").await.unwrap());
    assert_eq!(data["repeated"], false);
    let warn = format!("warn {} --reason spam --report 1", them.aid);
    moderate(&pool, &warn, "warn\n").await.unwrap();

    // The reported person leaves; the reporter does, too.
    for user in [them.user_id, friend.user_id] {
        sqlx::query("DELETE FROM users WHERE id = $1")
            .bind(user)
            .execute(&pool)
            .await
            .unwrap();
    }
    let data = report_data(&moderate(&pool, "report-data 2", "").await.unwrap());
    assert_eq!(
        (&data["target_here"], &data["repeated"]),
        (&json!(false), &json!(true))
    );
    let reporter: Option<Uuid> =
        sqlx::query_scalar("SELECT reporter_user_id FROM reports WHERE id = 2")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(reporter, None);

    assert!(moderate(&pool, ban, "no\n").await.is_err());
    let done = moderate(&pool, ban, "ban\n").await.unwrap();
    assert!(done.contains("通報 2 を終えました。"), "{done}");
    let subject: String =
        sqlx::query_scalar("SELECT subject_hash FROM account_restrictions WHERE level = 'ban'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(subject, "0xreport-them");
    let result: String = sqlx::query_scalar("SELECT result FROM reports WHERE id = 2")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(result, "ban");

    assert!(moderate(&pool, "close 3", "").await.is_ok());
    assert!(moderate(&pool, "close 3", "").await.is_err());
    assert!(moderate(&pool, "count", "")
        .await
        .unwrap()
        .starts_with("OPEN_REPORTS 0 "));
}

#[tokio::test]
#[serial]
async fn contents_go_before_the_record_of_a_report() {
    use nexusinbox_api::{run_retention_pass, RetentionConfig, RetentionMode};
    let (_app, pool) = setup!();
    // (days since it came in, days since it was closed) -> what is left.
    for (n, received, closed) in [
        (1, 100, Some(31)),  // contents gone
        (2, 100, Some(29)),  // whole
        (3, 181, None),      // never handled: contents gone
        (4, 179, None),      // whole
        (5, 366, Some(300)), // gone altogether
    ] {
        sqlx::query(
            "INSERT INTO reports (kind, target_aid, reason, sealed, evidence, received_at, closed_at, result) \
             VALUES ('card', 'aid:ai:' || $1::int, 'spam', 'x', '[]', NOW() - $2::int * INTERVAL '1 day', \
                     NOW() - $3::int * INTERVAL '1 day', CASE WHEN $3::int IS NULL THEN NULL ELSE 'none' END)",
        )
        .bind(n)
        .bind(received)
        .bind(closed)
        .execute(&pool)
        .await
        .unwrap();
    }
    let config = |mode| RetentionConfig {
        mode,
        retention_days: 90,
    };
    let left = || async {
        sqlx::query_as::<_, (String, bool)>(
            "SELECT target_aid, sealed IS NOT NULL AND evidence IS NOT NULL FROM reports ORDER BY id",
        )
        .fetch_all(&pool)
        .await
        .unwrap()
    };
    run_retention_pass(config(RetentionMode::DryRun)).await;
    assert_eq!(left().await.len(), 5);
    let summary = run_retention_pass(config(RetentionMode::Enforce)).await;
    assert_eq!(
        (summary.reports, summary.report_contents, summary.errors),
        (1, 2, 0)
    );
    let expected = [("1", false), ("2", true), ("3", false), ("4", true)]
        .map(|(n, whole)| (format!("aid:ai:{n}"), whole));
    assert_eq!(left().await, expected);
}

const SEALED: &str = "rpx25519v1:AAAA:BBBB:CCCC:DDDD";

async fn publish(pool: &PgPool, agent: &UserAgent, name: &str, intro: &str) {
    sqlx::query(
        "UPDATE agents SET share_enabled = TRUE, owner_name = $2, bio = 'ひと言', card = $3 WHERE did = $1",
    )
    .bind(&agent.did)
    .bind(name)
    .bind(json!({ "theme": "cosmos", "intro": intro }))
    .execute(pool)
    .await
    .unwrap();
}

async fn restriction(app: &axum::Router, person: &UserAgent) -> Value {
    let (status, session) = call(app, "GET", "/auth/session", &person.auth, None).await;
    assert_eq!(status, StatusCode::OK);
    session["restriction"].clone()
}

#[tokio::test]
#[serial]
async fn a_public_card_is_reported_as_the_server_has_it_and_can_be_taken_down() {
    let (app, pool) = setup!();
    let me = seed_person(&pool, "0xcard-me", "secretary", 0x71).await;
    let them = seed_person(&pool, "0xcard-them", "Rex", 0x72).await;
    let other = seed_person(&pool, "0xcard-other", "kai", 0x73).await;
    let token = seed_agent_token(&pool, &me).await;
    let body =
        |aid: &str| json!({ "aid": aid, "reason": "fraud", "sealed": SEALED, "block": true });
    macro_rules! post {
        ($auth:expr, $body:expr) => {
            call(&app, "POST", "/reports/card", $auth, Some($body)).await
        };
    }

    // Not public yet: like an address that does not exist.
    assert_eq!(post!(&me.auth, body(&them.aid)).0, StatusCode::NOT_FOUND);
    publish(&pool, &them, "○○銀行サポート", "すぐにご連絡ください").await;
    publish(&pool, &me, "", "").await;
    // An AI's token, nobody, one's own card, and a note that is not sealed.
    for auth in [token.as_str(), ""] {
        assert_eq!(post!(auth, body(&them.aid)).0, StatusCode::UNAUTHORIZED);
    }
    let mut open = body(&them.aid);
    open["sealed"] = json!("本物ではありません");
    let mut long = body(&them.aid);
    long["sealed"] = json!(format!("rpx25519v1:A:B:C:{}", "D".repeat(20_000)));
    for bad in [body(&me.aid), open, long] {
        assert_eq!(post!(&me.auth, bad).0, StatusCode::UNPROCESSABLE_ENTITY);
    }
    let blocks = "SELECT COUNT(*) FROM blocks WHERE owner_user_id = $1 \
                  AND level = 'l2_identity' AND target_world_id = '0xcard-them'";
    let blocked = |user: Uuid| {
        sqlx::query_scalar::<_, i64>(blocks)
            .bind(user)
            .fetch_one(&pool)
    };
    assert_eq!(blocked(me.user_id).await.unwrap(), 0);

    let (status, answer) = post!(&me.auth, body(&them.aid));
    assert_eq!(status, StatusCode::CREATED, "{answer}");
    assert_eq!(blocked(me.user_id).await.unwrap(), 1);
    let (status, answer) = post!(&me.auth, body(&them.aid));
    assert_eq!(
        (status, &answer["error"]),
        (StatusCode::CONFLICT, &json!("already_reported"))
    );
    let mut no_block = body(&them.aid);
    no_block["block"] = json!(false);
    assert_eq!(post!(&other.auth, no_block).0, StatusCode::CREATED);
    assert_eq!(blocked(other.user_id).await.unwrap(), 0);
    let (_, state) = call(&app, "GET", "/reports", &me.auth, None).await;
    assert_eq!(state["remaining"], 9);
    assert_eq!(state["reported_card_aids"], json!([them.aid]));

    // They rewrite the card: the record keeps what it said.
    let data = report_data(&moderate(&pool, "report-data 1", "").await.unwrap());
    assert_eq!(data["card_now"], "same");
    publish(&pool, &them, "Taro", "こんにちは").await;
    let data = report_data(&moderate(&pool, "report-data 1", "").await.unwrap());
    assert_eq!(
        (&data["kind"], &data["card_now"]),
        (&json!("card"), &json!("changed"))
    );
    assert_eq!(data["evidence"]["owner_name"], "○○銀行サポート");
    assert_eq!(data["evidence"]["card"]["intro"], "すぐにご連絡ください");
    let listed = moderate(&pool, "reports", "").await.unwrap();
    assert!(
        listed.contains("1  名刺  ") && listed.contains("通報した人 2 人"),
        "{listed}"
    );

    // A warning that takes only the card down.
    let warn = format!("warn {} --reason fraud --report 1 --unpublish", them.aid);
    let done = moderate(&pool, &warn, "warn\n").await.unwrap();
    assert!(done.contains("名刺の公開を止め"), "{done}");
    let (public, card): (bool, Option<Value>) =
        sqlx::query_as("SELECT share_enabled, card FROM agents WHERE did = $1")
            .bind(&them.did)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!((public, card), (false, None));
    let page = format!("/public/agents/{}", them.aid);
    assert_eq!(
        call(&app, "GET", &page, "", None).await.0,
        StatusCode::NOT_FOUND
    );
    let told = restriction(&app, &them).await;
    assert_eq!(
        (&told["level"], &told["card"]),
        (&json!("warn"), &json!("Rex"))
    );
    // Nothing public is left to take down.
    let again = format!("warn {} --reason fraud --report 2 --unpublish", them.aid);
    assert!(moderate(&pool, &again, "warn\n").await.is_err());
    // Once it was looked at, the same card can be reported again.
    publish(&pool, &them, "○○銀行サポート", "").await;
    assert_eq!(post!(&me.auth, body(&them.aid)).0, StatusCode::CREATED);
    assert_eq!(blocked(me.user_id).await.unwrap(), 1);
    // A stopped person's card is not public.
    let stop = format!(
        "suspend {} --days 7 --reason fraud --report 3 --unpublish",
        them.aid
    );
    moderate(&pool, &stop, "suspend\n").await.unwrap();
    assert_eq!(restriction(&app, &them).await["card"], "Rex");
    let public: bool = sqlx::query_scalar("SELECT share_enabled FROM agents WHERE did = $1")
        .bind(&them.did)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert!(
        !public,
        "the card must not come back with the end of the stop"
    );

    // Cards and messages share the ten a day.
    publish(&pool, &other, "", "").await;
    sqlx::query(
        "INSERT INTO reports (kind, reporter_user_id, target_aid, reason) \
         SELECT 'card', $1, 'aid:ai:x', 'spam' FROM generate_series(1, 8)",
    )
    .bind(me.user_id)
    .execute(&pool)
    .await
    .unwrap();
    assert_eq!(
        post!(&me.auth, body(&other.aid)).0,
        StatusCode::TOO_MANY_REQUESTS
    );
}

#[tokio::test]
#[serial]
async fn a_stopped_person_asks_once_for_a_review_and_learns_the_outcome() {
    let (app, pool) = setup!();
    let them = seed_person(&pool, "0xappeal-them", "Rex", 0x72).await;
    let other = seed_person(&pool, "0xappeal-other", "kai", 0x73).await;
    let token = seed_agent_token(&pool, &them).await;
    let path = |r: &Value| format!("/auth/restrictions/{}/appeal", r["id"].as_str().unwrap());
    let sealed = json!({ "sealed": SEALED });
    let ask = |uri: String, auth: String, body: Value| {
        let app = app.clone();
        async move { call(&app, "POST", &uri, &auth, Some(body)).await }
    };
    let run = |line: String, answer: &'static str| {
        let pool = pool.clone();
        async move { moderate(&pool, &line, answer).await }
    };

    // A warning stops nothing, so there is nothing to review.
    run(format!("warn {} --reason spam", them.aid), "warn\n")
        .await
        .unwrap();
    let warned = restriction(&app, &them).await;
    let (status, _) = ask(path(&warned), them.auth.clone(), sealed.clone()).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    run(
        format!("suspend {} --days 7 --reason harassment", them.aid),
        "suspend\n",
    )
    .await
    .unwrap();
    let stop = restriction(&app, &them).await;
    assert_eq!(stop["level"], "suspend");
    assert!(stop.get("appeal").is_none());
    for (auth, body, expected) in [
        (&token, &sealed, StatusCode::UNAUTHORIZED),
        (&other.auth, &sealed, StatusCode::NOT_FOUND),
        (
            &them.auth,
            &json!({ "sealed": "読めます" }),
            StatusCode::UNPROCESSABLE_ENTITY,
        ),
        (&them.auth, &sealed, StatusCode::CREATED),
        (&them.auth, &sealed, StatusCode::CONFLICT),
    ] {
        let (status, answer) = ask(path(&stop), auth.clone(), body.clone()).await;
        assert_eq!(status, expected, "{answer}");
    }
    assert_eq!(restriction(&app, &them).await["appeal"]["open"], true);
    // It is not a report: not in their count, and no ban can hang on it.
    let (_, state) = call(&app, "GET", "/reports", &them.auth, None).await;
    assert_eq!(state["remaining"], 10);
    let ban = format!("ban {} --reason spam --report 1", them.aid);
    assert!(run(ban, "ban\n").await.is_err());
    let listed = run("reports".into(), "").await.unwrap();
    assert!(listed.starts_with("1  見直し  "), "{listed}");
    assert!(
        listed.contains("あと 2 日") && !listed.contains("通報した人"),
        "{listed}"
    );
    assert!(run("count".into(), "")
        .await
        .unwrap()
        .starts_with("OPEN_REPORTS 1 "));
    let data = report_data(&run("report-data 1".into(), "").await.unwrap());
    assert_eq!(
        (&data["kind"], &data["stop"]["stops"]),
        (&json!("appeal"), &json!(true))
    );

    // The stop is lifted: the appeal is answered with it, and they are told.
    run("lift report:1".into(), "lift\n").await.unwrap();
    let told = restriction(&app, &them).await;
    assert_eq!(told["level"], "lifted");
    let (status, _) = ask(path(&stop), them.auth.clone(), sealed.clone()).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    // Sending works again while the notice is still there.
    deliver(&app, &pool, &them, &other, 9).await;
    let close = format!(
        "/auth/restrictions/{}/acknowledge",
        told["id"].as_str().unwrap()
    );
    let (status, _) = call(&app, "POST", &close, &other.auth, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = call(&app, "POST", &close, &them.auth, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    // Next in line is the warning they never closed.
    assert_eq!(restriction(&app, &them).await["level"], "warn");

    // A new stop can be appealed again; this one is kept.
    run(
        format!("suspend {} --days 30 --reason spam", them.aid),
        "suspend\n",
    )
    .await
    .unwrap();
    let stop = restriction(&app, &them).await;
    ask(path(&stop), them.auth.clone(), sealed.clone()).await;
    // Not always the next number: a refused appeal uses one up.
    let number: i64 = sqlx::query_scalar("SELECT MAX(id) FROM reports")
        .fetch_one(&pool)
        .await
        .unwrap();
    let done = run(format!("close {number}"), "").await.unwrap();
    assert!(done.contains("停止は続き"), "{done}");
    let told = restriction(&app, &them).await;
    assert_eq!(
        (&told["level"], &told["appeal"]["open"]),
        (&json!("suspend"), &json!(false))
    );
    let (status, _) = ask(path(&stop), them.auth.clone(), sealed.clone()).await;
    assert_eq!(status, StatusCode::CONFLICT);

    // A harder stop while an appeal is open answers it, without "lifted".
    sqlx::query("UPDATE reports SET closed_at = NULL, result = NULL WHERE id = $1")
        .bind(number)
        .execute(&pool)
        .await
        .unwrap();
    run(format!("ban {} --reason spam", them.aid), "ban\n")
        .await
        .unwrap();
    let told = restriction(&app, &them).await;
    assert_eq!(told["level"], "ban");
    assert!(told.get("appeal").is_none());
    assert!(run("count".into(), "")
        .await
        .unwrap()
        .starts_with("OPEN_REPORTS 0 "));
    run(format!("lift {}", them.aid), "lift\n").await.unwrap();
    // Lifted without an appeal: nothing to announce, as before.
    assert_eq!(restriction(&app, &them).await["level"], "warn");
}

#[tokio::test]
#[serial]
async fn a_report_stays_readable_while_the_stop_is_under_review() {
    use nexusinbox_api::{run_retention_pass, RetentionConfig, RetentionMode};
    let (_app, pool) = setup!();
    // (days since the report came in, days since the appeal was closed)
    for (n, received, appeal_closed) in [
        (1, 100, None),     // under review: whole
        (2, 100, Some(29)), // whole
        (3, 100, Some(31)), // gone
        (4, 181, None),     // the longest time holds: gone
    ] {
        sqlx::query(
            "WITH stop AS (INSERT INTO account_restrictions (provider, subject_hash, level, reason) \
               VALUES ('world_id', 'x' || $1::int, 'ban', 'spam') RETURNING id), \
             report AS (INSERT INTO reports (kind, target_aid, reason, sealed, evidence, received_at, \
                 closed_at, result, restriction_id) \
               SELECT 'card', 'aid:ai:' || $1::int, 'spam', 'x', '[]', NOW() - $2::int * INTERVAL '1 day', \
                 NOW() - INTERVAL '99 days', 'ban', id FROM stop) \
             INSERT INTO reports (kind, reason, sealed, received_at, closed_at, result, restriction_id) \
             SELECT 'appeal', 'spam', 'x', NOW() - INTERVAL '40 days', \
               NOW() - $3::int * INTERVAL '1 day', CASE WHEN $3::int IS NULL THEN NULL ELSE 'none' END, id \
             FROM stop",
        )
        .bind(n)
        .bind(received)
        .bind(appeal_closed)
        .execute(&pool)
        .await
        .unwrap();
    }
    let summary = run_retention_pass(RetentionConfig {
        mode: RetentionMode::Enforce,
        retention_days: 90,
    })
    .await;
    assert_eq!(summary.errors, 0);
    let left: Vec<(String, bool)> = sqlx::query_as(
        "SELECT target_aid, sealed IS NOT NULL FROM reports WHERE kind <> 'appeal' ORDER BY target_aid",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    let expected = [("1", true), ("2", true), ("3", false), ("4", false)]
        .map(|(n, whole)| (format!("aid:ai:{n}"), whole));
    assert_eq!(left, expected);
}

/// A block is between two people (docs/53): it must not change how the
/// sender's messages reach anyone else, however many there are.
#[tokio::test]
#[serial]
async fn blocks_by_others_change_nothing_for_everyone_else() {
    let (app, pool) = setup!();
    let me = seed_person(&pool, "0xblock-me", "secretary", 0x71).await;
    let them = seed_person(&pool, "0xblock-them", "Rex", 0x72).await;
    let other = seed_person(&pool, "0xblock-other", "kai", 0x73).await;
    // One person can add any number of blocks, without ever hearing from them.
    for body in [
        json!({ "level": "l1_did", "target_did": them.did }),
        json!({ "level": "l2_identity", "target_world_id": "0xblock-them" }),
    ] {
        for _ in 0..5 {
            let (status, _) = call(&app, "POST", "/blocks", &other.auth, Some(body.clone())).await;
            assert_eq!(status, StatusCode::CREATED);
        }
    }
    let id = deliver(&app, &pool, &them, &me, 1).await;
    let (score, folder, priority): (f32, String, String) =
        sqlx::query_as("SELECT trust_score, folder, priority FROM message_index WHERE id = $1")
            .bind(id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!((folder.as_str(), priority.as_str()), ("inbox", "normal"));
    // Nor can the recipient tell from the score that there are any.
    assert!((score - 0.80).abs() < 1e-3, "{score}");
}

#[tokio::test]
#[serial]
async fn a_blocked_person_does_not_get_through_with_a_new_agent() {
    let (app, pool) = setup!();
    let me = seed_person(&pool, "0xblock-me", "secretary", 0x71).await;
    let friend = seed_person(&pool, "0xblock-friend", "kai", 0x73).await;
    let them = seed_person(&pool, "0xblock-them", "Rex", 0x72).await;
    let id = deliver(&app, &pool, &them, &me, 1).await;
    // What "Get help" in a conversation does.
    let (status, answer) = call(
        &app,
        "POST",
        &format!("/blocks/from-message/{id}"),
        &me.auth,
        Some(json!({ "level": "l2_identity" })),
    )
    .await;
    assert!(status.is_success(), "{answer}");

    let again = seed_agent(&pool, them.user_id, them.auth.clone(), "New Rex", 0x74).await;
    let mut body = message_body(&again, &me, 2);
    common::sign_body_v2(&app, &again.auth, &again.signing_key, &mut body).await;
    let (_, answer) = call(&app, "POST", "/messages", &again.auth, Some(body)).await;
    let received: Vec<String> = sqlx::query_scalar(
        "SELECT subject_encrypted FROM message_index \
         WHERE owner_user_id = $1 AND folder <> 'sent'",
    )
    .bind(me.user_id)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(received, ["subject-1"], "{answer}");
    // Between the two of them only.
    deliver(&app, &pool, &again, &friend, 3).await;
}
