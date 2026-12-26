//! DB-mode integration tests for reports to the operator (docs/51, stage B).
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

/// `from` sends `to` a message; returns the id of the recipient's copy.
async fn deliver(
    app: &axum::Router,
    pool: &PgPool,
    from: &UserAgent,
    to: &UserAgent,
    n: u8,
) -> Uuid {
    let mut body = json!({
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
    });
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

fn report(reason: &str, ids: &[Uuid]) -> Value {
    json!({ "reason": reason, "sealed": "rpx25519v1:AAAA:BBBB:CCCC:DDDD", "message_ids": ids })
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
async fn only_the_signed_in_recipient_can_report_and_only_once() {
    let (app, pool) = setup!();
    let me = seed_person(&pool, "0xreport-me", "secretary", 0x71).await;
    let them = seed_person(&pool, "0xreport-them", "rex", 0x72).await;
    let other = seed_person(&pool, "0xreport-other", "kai", 0x73).await;
    let bad = deliver(&app, &pool, &them, &me, 1).await;
    let bad2 = deliver(&app, &pool, &them, &me, 2).await;
    let fine = deliver(&app, &pool, &other, &me, 3).await;
    let theirs = deliver(&app, &pool, &me, &them, 4).await;
    let token = seed_agent_token(&pool, &me).await;

    // An AI's token, or nobody.
    for auth in [token.as_str(), ""] {
        for (method, body) in [("GET", None), ("POST", Some(report("spam", &[bad])))] {
            let (status, answer) = call(&app, method, "/reports", auth, body).await;
            assert_eq!(status, StatusCode::UNAUTHORIZED, "{method}: {answer}");
        }
    }
    // A message of someone else's looks like one that does not exist.
    for ids in [vec![theirs], vec![Uuid::new_v4()], vec![bad, theirs]] {
        let (status, _) = call(
            &app,
            "POST",
            "/reports",
            &me.auth,
            Some(report("spam", &ids)),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{ids:?}");
    }
    // My own copy of what I sent, two people at once, nothing, too many,
    // an unknown reason, and contents that are not sealed.
    let mine: Uuid = sqlx::query_scalar(
        "SELECT id FROM message_index WHERE owner_user_id = $1 AND folder = 'sent'",
    )
    .bind(me.user_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    let eleven: Vec<Uuid> = (0..11).map(|_| Uuid::new_v4()).collect();
    let mut open = report("spam", &[bad]);
    open["sealed"] = json!("今すぐ返事をしないと");
    for body in [
        report("spam", &[mine]),
        report("spam", &[bad, fine]),
        report("spam", &[]),
        report("spam", &eleven),
        report("rude", &[bad]),
        open,
    ] {
        let (status, answer) = call(&app, "POST", "/reports", &me.auth, Some(body.clone())).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}: {answer}");
    }

    // Ten long messages are far larger than any other request may be.
    let mut body = report("harassment", &[bad, bad2]);
    body["sealed"] = json!(format!("rpx25519v1:AAAA:BBBB:CCCC:{}", "D".repeat(900_000)));
    let (status, answer) = call(&app, "POST", "/reports", &me.auth, Some(body)).await;
    assert_eq!(status, StatusCode::CREATED, "{answer}");
    let (status, answer) = call(
        &app,
        "POST",
        "/reports",
        &me.auth,
        Some(report("spam", &[bad2])),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(answer["error"], "already_reported");
    let (_, state) = call(&app, "GET", "/reports", &me.auth, None).await;
    assert_eq!(state["remaining"], 9);
    assert_eq!(state["reported_message_ids"].as_array().unwrap().len(), 2);
    // Whoever was reported learns nothing.
    let (_, state) = call(&app, "GET", "/reports", &them.auth, None).await;
    assert_eq!(
        state,
        json!({ "remaining": 10, "reported_message_ids": [] })
    );

    // What the server adds is its own record, not the reporter's word.
    let data = report_data(&moderate(&pool, "report-data 1", "").await.unwrap());
    assert_eq!(data["target_aid"], them.aid.as_str());
    assert_eq!(data["evidence"].as_array().unwrap().len(), 2);
    for fact in data["evidence"].as_array().unwrap() {
        assert_eq!(fact["sender_did"], them.did.as_str());
        assert_eq!(fact["recipient_aid"], me.aid.as_str());
        assert_eq!(fact["key_ok"], true);
    }

    // Ten a day.
    sqlx::query(
        "INSERT INTO reports (reporter_user_id, target_aid, reason) \
         SELECT $1, 'aid:ai:x', 'spam' FROM generate_series(1, 9)",
    )
    .bind(me.user_id)
    .execute(&pool)
    .await
    .unwrap();
    let (status, answer) = call(
        &app,
        "POST",
        "/reports",
        &me.auth,
        Some(report("spam", &[fine])),
    )
    .await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS, "{answer}");
    sqlx::query("UPDATE reports SET received_at = NOW() - INTERVAL '25 hours'")
        .execute(&pool)
        .await
        .unwrap();
    let (status, _) = call(
        &app,
        "POST",
        "/reports",
        &me.auth,
        Some(report("spam", &[fine])),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
}

#[tokio::test]
#[serial]
async fn a_retired_key_counts_only_for_the_time_it_was_theirs() {
    let (app, pool) = setup!();
    let me = seed_person(&pool, "0xreport-me", "secretary", 0x71).await;
    let them = seed_person(&pool, "0xreport-them", "rex", 0x72).await;
    let before = deliver(&app, &pool, &them, &me, 1).await;
    let after = deliver(&app, &pool, &them, &me, 2).await;
    // They take the device off their agent, hoping not to be reported.
    sqlx::query(
        "UPDATE agent_identity_keys SET status = 'retired', retired_at = NOW() WHERE did = $1",
    )
    .bind(&them.did)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("UPDATE message_index SET created_at = NOW() + INTERVAL '1 minute' WHERE id = $1")
        .bind(after)
        .execute(&pool)
        .await
        .unwrap();
    let body = report("spam", &[before, after]);
    let (status, answer) = call(&app, "POST", "/reports", &me.auth, Some(body)).await;
    assert_eq!(status, StatusCode::CREATED, "{answer}");
    let data = report_data(&moderate(&pool, "report-data 1", "").await.unwrap());
    for fact in data["evidence"].as_array().unwrap() {
        let id = fact["message_id"].as_str().unwrap();
        assert_eq!(fact["key_ok"], id == before.to_string(), "{fact}");
    }
}

#[tokio::test]
#[serial]
async fn the_operator_can_stop_someone_who_left_after_being_reported() {
    let (app, pool) = setup!();
    let me = seed_person(&pool, "0xreport-me", "secretary", 0x71).await;
    let them = seed_person(&pool, "0xreport-them", "rex", 0x72).await;
    let friend = seed_person(&pool, "0xreport-friend", "kai", 0x73).await;
    let first = deliver(&app, &pool, &them, &me, 1).await;
    let second = deliver(&app, &pool, &them, &friend, 2).await;
    let other = deliver(&app, &pool, &friend, &me, 3).await;
    assert_eq!(
        moderate(&pool, "count", "").await.unwrap(),
        "OPEN_REPORTS 0 -\n"
    );
    for (auth, reason, id) in [
        (&me.auth, "spam", first),
        (&friend.auth, "fraud", second),
        (&me.auth, "other", other),
    ] {
        let (status, answer) =
            call(&app, "POST", "/reports", auth, Some(report(reason, &[id]))).await;
        assert_eq!(status, StatusCode::CREATED, "{answer}");
    }
    let listed = moderate(&pool, "reports", "").await.unwrap();
    // The most urgent first, with how many people reported the same person.
    let lines: Vec<&str> = listed.lines().collect();
    assert!(
        lines[0].starts_with("2 ") && lines[0].contains("通報した人 2 人"),
        "{listed}"
    );
    assert!(lines[0].contains("あと 24 時間"), "{listed}");
    assert!(listed.contains("あと 7 日"), "{listed}");
    let count = moderate(&pool, "count", "").await.unwrap();
    assert!(count.starts_with("OPEN_REPORTS 3 20"), "{count}");

    // A report about someone else does not go with this ban.
    let wrong = format!("ban {} --reason fraud --report 3", them.aid);
    assert!(moderate(&pool, &wrong, "ban\n").await.is_err());

    // The reported person leaves; the reporter does, too.
    for user in [them.user_id, friend.user_id] {
        sqlx::query("DELETE FROM users WHERE id = $1")
            .bind(user)
            .execute(&pool)
            .await
            .unwrap();
    }
    let data = report_data(&moderate(&pool, "report-data 2", "").await.unwrap());
    assert_eq!(data["target_here"], false);
    assert!(data["sealed"].is_string());
    let reporter: Option<Uuid> =
        sqlx::query_scalar("SELECT reporter_user_id FROM reports WHERE id = 2")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(reporter, None);

    let ban = "ban report:2 --reason fraud --report 2";
    assert!(moderate(&pool, ban, "no\n").await.is_err());
    let done = moderate(&pool, ban, "ban\n").await.unwrap();
    assert!(done.contains("通報 2 を終えました。"), "{done}");
    let (level, subject): (String, String) =
        sqlx::query_as("SELECT level, subject_hash FROM account_restrictions")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!((level.as_str(), subject.as_str()), ("ban", "0xreport-them"));
    let result: String = sqlx::query_scalar("SELECT result FROM reports WHERE id = 2")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(result, "ban");

    assert!(moderate(&pool, "close 1", "").await.is_ok());
    assert!(moderate(&pool, "close 1", "").await.is_err());
    assert!(moderate(&pool, "count", "")
        .await
        .unwrap()
        .starts_with("OPEN_REPORTS 1 "));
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
            "INSERT INTO reports (target_aid, reason, sealed, evidence, received_at, closed_at, result) \
             VALUES ('aid:ai:' || $1::int, 'spam', 'x', '[]', NOW() - $2::int * INTERVAL '1 day', \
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
