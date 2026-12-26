//! Messages a recipient reports to the operator (docs/51, stage B).
//!
//! The browser seals what it hands over to the operator's public key. This
//! server never sees the text or a key; it adds what it knows itself (who
//! the sending device belonged to) for the operator to check the contents
//! against. Only a signed-in person can report, never an agent token: a
//! message could talk an AI into it.

use super::*;

const MAX_REPORTS_PER_DAY: i64 = 10;
const MAX_REPORT_MESSAGES: usize = 10;
/// Ten messages at the size limit of a send, sealed.
const MAX_SEALED_LEN: usize = 1_000_000;
pub(crate) const MAX_REPORT_BODY_BYTES: usize = MAX_SEALED_LEN + 4096;
const SEALED_PREFIX: &str = "rpx25519v1:";

#[derive(Deserialize)]
pub(crate) struct CreateReportRequest {
    reason: String,
    sealed: String,
    message_ids: Vec<Uuid>,
}

/// What the report dialog needs before it opens.
#[derive(Serialize)]
pub(crate) struct ReportStatusResponse {
    remaining: i64,
    reported_message_ids: Vec<Uuid>,
}

async fn session_pool(
    state: &AppState,
    headers: &HeaderMap,
) -> Result<(Uuid, PgPool), (StatusCode, Json<ErrorResponse>)> {
    let user_id = parse_user_uuid(&authenticated_user_id(state, headers).await?)?;
    let pool = state
        .database_pool()
        .await
        .map_err(|message| internal_server_error(&message))?
        .ok_or_else(database_required_but_unavailable_error)?;
    Ok((user_id, pool))
}

const REPORTS_LAST_DAY: &str = "SELECT COUNT(*) FROM reports \
     WHERE reporter_user_id = $1 AND received_at > NOW() - INTERVAL '1 day'";

/// GET /reports — how many more the person can send now, and which messages
/// they reported already. Nothing about what became of them.
pub(crate) async fn report_status(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<ReportStatusResponse>, (StatusCode, Json<ErrorResponse>)> {
    let (user_id, pool) = session_pool(&state, &headers).await?;
    let failed = |e| internal_error("failed to read reports", e);
    let sent: i64 = sqlx::query_scalar(REPORTS_LAST_DAY)
        .bind(user_id)
        .fetch_one(&pool)
        .await
        .map_err(failed)?;
    let reported_message_ids = sqlx::query_scalar(
        "SELECT m.message_id FROM report_messages m JOIN reports r ON r.id = m.report_id \
         WHERE r.reporter_user_id = $1",
    )
    .bind(user_id)
    .fetch_all(&pool)
    .await
    .map_err(failed)?;
    Ok(Json(ReportStatusResponse {
        remaining: (MAX_REPORTS_PER_DAY - sent).max(0),
        reported_message_ids,
    }))
}

fn refused(status: StatusCode, error: &str, message: &str) -> (StatusCode, Json<ErrorResponse>) {
    (
        status,
        Json(ErrorResponse {
            error: error.to_string(),
            message: message.to_string(),
        }),
    )
}

/// POST /reports — hands messages the person received to the operator.
pub(crate) async fn create_report(
    State(state): State<AppState>,
    headers: HeaderMap,
    JsonBody(payload): JsonBody<CreateReportRequest>,
) -> Result<StatusCode, (StatusCode, Json<ErrorResponse>)> {
    let (user_id, pool) = session_pool(&state, &headers).await?;
    if !moderation::REASONS.contains(&payload.reason.as_str()) {
        return Err(validation_error("unknown reason"));
    }
    let mut ids = payload.message_ids;
    ids.sort();
    ids.dedup();
    if ids.is_empty() || ids.len() > MAX_REPORT_MESSAGES {
        return Err(validation_error("a report holds 1 to 10 messages"));
    }
    let sealed_ok = payload.sealed.len() <= MAX_SEALED_LEN
        && payload.sealed.strip_prefix(SEALED_PREFIX).is_some_and(|s| {
            s.split(':').count() == 4
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b':'))
        });
    if !sealed_ok {
        return Err(validation_error("sealed is not a sealed report"));
    }

    let failed = |e| internal_error("failed to save the report", e);
    let mut tx = pool.begin().await.map_err(failed)?;
    // One report of a person at a time: the daily limit and "once only" hold.
    sqlx::query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE")
        .bind(user_id)
        .execute(&mut *tx)
        .await
        .map_err(failed)?;

    // Whose device sent each message, and whether that key was theirs then.
    let rows = sqlx::query(
        r#"
        SELECT m.id, m.sender_did, m.subject_encrypted,
               s.aid AS sender_aid, s.user_id AS sender_user, s.key_ok,
               r.aid AS recipient_aid
        FROM message_index m
        LEFT JOIN LATERAL (
            SELECT i.aid, i.user_id, d.key_ok
            FROM (
                SELECT 1 AS rank, k.aid,
                       k.activated_at <= m.created_at
                         AND COALESCE(k.retired_at >= m.created_at, TRUE) AS key_ok
                FROM agent_identity_keys k WHERE k.did = m.sender_did
                UNION ALL
                SELECT 2, ai.aid, TRUE
                FROM agents a JOIN agent_identities ai ON ai.agent_id = a.id
                WHERE a.did = m.sender_did
            ) d JOIN agent_identities i ON i.aid = d.aid
            ORDER BY d.rank LIMIT 1
        ) s ON TRUE
        LEFT JOIN LATERAL (
            SELECT i.aid
            FROM (
                SELECT k.aid FROM agent_identity_keys k WHERE k.did = m.recipient_did
                UNION ALL
                SELECT ai.aid
                FROM agents a JOIN agent_identities ai ON ai.agent_id = a.id
                WHERE a.did = m.recipient_did
            ) d JOIN agent_identities i ON i.aid = d.aid
            WHERE i.user_id = $1 LIMIT 1
        ) r ON TRUE
        WHERE m.owner_user_id = $1 AND m.id = ANY($2)
        "#,
    )
    .bind(user_id)
    .bind(&ids)
    .fetch_all(&mut *tx)
    .await
    .map_err(failed)?;
    // Someone else's message is answered for like one that does not exist.
    if rows.len() != ids.len() {
        return Err(not_found_error("message not found"));
    }

    let mut target: Option<(String, Uuid)> = None;
    let mut evidence = Vec::with_capacity(rows.len());
    for row in &rows {
        let sender = row
            .get::<Option<String>, _>("sender_aid")
            .zip(row.get::<Option<Uuid>, _>("sender_user"));
        let one_target = |s: &(String, Uuid)| {
            s.1 != user_id && target.as_ref().is_none_or(|t: &(String, Uuid)| t == s)
        };
        if !sender.as_ref().is_none_or(one_target) {
            return Err(validation_error(
                "a report holds messages received from one other agent",
            ));
        }
        let recipient_aid: Option<String> = row.get("recipient_aid");
        let (Some(sender), Some(recipient_aid)) = (sender, recipient_aid) else {
            return Err(refused(
                StatusCode::UNPROCESSABLE_ENTITY,
                "sender_unknown",
                "the agent that sent or received this message no longer exists",
            ));
        };
        evidence.push(serde_json::json!({
            "message_id": row.get::<Uuid, _>("id"),
            "sender_did": row.get::<String, _>("sender_did"),
            "recipient_aid": recipient_aid,
            "key_ok": row.get::<Option<bool>, _>("key_ok").unwrap_or(false),
            "subject_sha256":
                envelope_v2::sha256_b64(&row.get::<String, _>("subject_encrypted")),
        }));
        target = Some(sender);
    }
    let Some((target_aid, target_user)) = target else {
        return Err(not_found_error("message not found"));
    };

    let sent: i64 = sqlx::query_scalar(REPORTS_LAST_DAY)
        .bind(user_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(failed)?;
    if sent >= MAX_REPORTS_PER_DAY {
        return Err(refused(
            StatusCode::TOO_MANY_REQUESTS,
            "report_limit",
            "no more reports today",
        ));
    }
    let again: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM report_messages WHERE message_id = ANY($1))",
    )
    .bind(&ids)
    .fetch_one(&mut *tx)
    .await
    .map_err(failed)?;
    if again {
        return Err(refused(
            StatusCode::CONFLICT,
            "already_reported",
            "a message in this report was reported before",
        ));
    }

    let identity: Option<(String, String)> = sqlx::query_as(
        "SELECT provider, subject_hash FROM user_identities WHERE user_id = $1 \
         ORDER BY created_at, provider LIMIT 1",
    )
    .bind(target_user)
    .fetch_optional(&mut *tx)
    .await
    .map_err(failed)?;
    let (provider, subject_hash) = identity.unzip();
    let report_id: i64 = sqlx::query_scalar(
        "INSERT INTO reports (reporter_user_id, target_provider, target_subject_hash, \
                              target_aid, reason, sealed, evidence) \
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id",
    )
    .bind(user_id)
    .bind(provider)
    .bind(subject_hash)
    .bind(target_aid)
    .bind(&payload.reason)
    .bind(&payload.sealed)
    .bind(serde_json::Value::Array(evidence))
    .fetch_one(&mut *tx)
    .await
    .map_err(failed)?;
    sqlx::query(
        "INSERT INTO report_messages (message_id, report_id) SELECT UNNEST($1::uuid[]), $2",
    )
    .bind(&ids)
    .bind(report_id)
    .execute(&mut *tx)
    .await
    .map_err(failed)?;
    tx.commit().await.map_err(failed)?;
    Ok(StatusCode::CREATED)
}
