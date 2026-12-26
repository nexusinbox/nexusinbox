//! Warnings, temporary stops and bans of a person (docs/51), and the
//! operator's side of reports (reports.rs takes them in).
//!
//! The state is read from the database wherever it matters and never put
//! into a token or session, so a decision takes effect at once. Decisions
//! are made only with the operator's command (`nexusinbox-api moderate …`,
//! see scripts/nexus-mod); there is no HTTP endpoint for them.

use super::*;
use std::io::{BufRead, Write};

/// SQL: the restriction row `r` stops its person now. A lapsed `until`
/// ends a temporary stop by itself; a warning stops nothing.
const STOPS_NOW: &str = "r.lifted_at IS NULL AND (r.level = 'ban' OR r.until > NOW())";

/// SQL: the person with this `users.id` expression is stopped now.
pub(crate) fn person_is_stopped_sql(user_id: &str) -> String {
    format!(
        "EXISTS (SELECT 1 FROM user_identities i \
                 JOIN account_restrictions r USING (provider, subject_hash) \
                 WHERE i.user_id = {user_id} AND {STOPS_NOW})"
    )
}

/// What the person is told about their account. Never who reported it.
#[derive(Serialize)]
pub(crate) struct AccountRestriction {
    id: Uuid,
    level: String,
    reason: String,
    created_at: String,
    until: Option<String>,
}

/// The decision to show the person: a ban before a temporary stop before a
/// warning they have not closed yet.
pub(crate) async fn current_restriction(
    pool: &PgPool,
    user_id: Uuid,
) -> Result<Option<AccountRestriction>, sqlx::Error> {
    let row = sqlx::query(&format!(
        r#"
        SELECT r.id, r.level, r.reason,
               to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
               to_char(r.until AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS until
        FROM user_identities i
        JOIN account_restrictions r USING (provider, subject_hash)
        WHERE i.user_id = $1
          AND (({STOPS_NOW})
               OR (r.level = 'warn' AND r.lifted_at IS NULL AND r.acknowledged_at IS NULL))
        ORDER BY array_position(ARRAY['ban', 'suspend', 'warn'], r.level), r.created_at DESC
        LIMIT 1
        "#
    ))
    .bind(user_id)
    .fetch_optional(pool)
    .await?;
    Ok(row.map(|row| AccountRestriction {
        id: row.get("id"),
        level: row.get("level"),
        reason: row.get("reason"),
        created_at: row.get("created_at"),
        until: row.get("until"),
    }))
}

/// Refuses what a stopped person may not do: send, publish a card, add
/// agents or connections. The text is for the AI that gets it, too.
pub(crate) async fn ensure_not_stopped(
    pool: &PgPool,
    user_id: Uuid,
) -> Result<(), (StatusCode, Json<ErrorResponse>)> {
    let stopped: bool =
        sqlx::query_scalar(&format!("SELECT {}", person_is_stopped_sql("$1::uuid")))
            .bind(user_id)
            .fetch_one(pool)
            .await
            .map_err(|e| internal_error("failed to check the account's state", e))?;
    if stopped {
        return Err((
            StatusCode::FORBIDDEN,
            Json(ErrorResponse {
                error: "account_restricted".to_string(),
                message: "This account is stopped and cannot do this now. Do not retry. \
                          Tell the person to open NexusInbox for details."
                    .to_string(),
            }),
        ));
    }
    Ok(())
}

/// Whether the agent behind `did` belongs to a banned person other than the
/// caller. Such an agent is answered for like one that does not exist.
pub(crate) async fn recipient_is_banned(
    pool: &PgPool,
    did: &str,
    caller: Uuid,
) -> Result<bool, (StatusCode, Json<ErrorResponse>)> {
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM agent_identity_keys k \
           JOIN agent_identities a USING (aid) \
           JOIN user_identities i ON i.user_id = a.user_id \
           JOIN account_restrictions r USING (provider, subject_hash) \
           WHERE k.did = $1 AND a.user_id <> $2 \
             AND r.level = 'ban' AND r.lifted_at IS NULL)",
    )
    .bind(did)
    .bind(caller)
    .fetch_one(pool)
    .await
    .map_err(|e| internal_error("failed to check the recipient's state", e))
}

/// Whether this identity is banned, for a login that would open a new
/// account. Runs in the login's transaction, under its identity lock.
pub(crate) async fn identity_is_banned(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    provider: &str,
    subject_hash: &str,
) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM account_restrictions \
           WHERE provider = $1 AND subject_hash = $2 AND level = 'ban' AND lifted_at IS NULL)",
    )
    .bind(provider)
    .bind(subject_hash)
    .fetch_one(&mut **tx)
    .await
}

/// POST /auth/restrictions/{id}/acknowledge — the person closes the notice
/// of a warning. A stop or a ban cannot be closed.
pub(crate) async fn acknowledge_warning(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, (StatusCode, Json<ErrorResponse>)> {
    let user_id = parse_user_uuid(&authenticated_user_id(&state, &headers).await?)?;
    let pool = state
        .database_pool()
        .await
        .map_err(|message| internal_server_error(&message))?
        .ok_or_else(database_required_but_unavailable_error)?;
    let closed = sqlx::query(
        "UPDATE account_restrictions r SET acknowledged_at = COALESCE(acknowledged_at, NOW()) \
         FROM user_identities i \
         WHERE r.id = $1 AND r.level = 'warn' AND i.user_id = $2 \
           AND i.provider = r.provider AND i.subject_hash = r.subject_hash",
    )
    .bind(id)
    .bind(user_id)
    .execute(&pool)
    .await
    .map_err(|e| internal_error("failed to close the notice", e))?;
    if closed.rows_affected() == 0 {
        return Err(not_found_error("no such notice"));
    }
    Ok(StatusCode::NO_CONTENT)
}

// ---------------------------------------------------------------------------
// The operator's command
// ---------------------------------------------------------------------------

const USAGE: &str = "\
使い方（相手は aid:ai:… で指定）
  status  <相手>                                いまの状態と、これまでの記録
  warn    <相手> --reason <理由>                注意する
  suspend <相手> --days <7|30> --reason <理由>  一時停止
  ban     <相手> --reason <理由>                期限なしで止める
  lift    <相手 または list の番号>             停止・BAN を解く
  list                                          いま止めている人の一覧（退会した人も）
  reports                                       未対応の通報
  show    <通報の番号>                          通報の中身を開く（手元の鍵が要る）
  close   <通報の番号>                          通報を、何もせずに終える
warn・suspend・ban に --report <通報の番号> を付けると、その通報も終える
相手が退会していたら、<相手> のかわりに report:<通報の番号>
理由: spam（迷惑メッセージ） harassment（嫌がらせ） fraud（詐欺・なりすまし）
      illegal（違法・危険な内容） other（そのほか）";

pub(crate) const REASONS: [&str; 5] = ["spam", "harassment", "fraud", "illegal", "other"];

fn reason_ja(reason: &str) -> &'static str {
    match reason {
        "spam" => "迷惑メッセージ",
        "harassment" => "嫌がらせ",
        "fraud" => "詐欺・なりすまし",
        "illegal" => "違法・危険な内容",
        _ => "そのほか",
    }
}

fn level_ja(level: &str) -> &'static str {
    match level {
        "warn" => "注意",
        "suspend" => "一時停止",
        _ => "BAN",
    }
}

/// Japan time, for the operator.
fn jst(epoch: i64) -> String {
    let zone = chrono::FixedOffset::east_opt(9 * 3600).expect("a valid offset");
    DateTime::<Utc>::from_timestamp(epoch, 0)
        .map(|at| at.with_timezone(&zone).format("%Y-%m-%d %H:%M").to_string())
        .unwrap_or_default()
}

struct Command {
    name: String,
    target: Option<String>,
    days: Option<i64>,
    reason: Option<String>,
    report: Option<i64>,
}

fn parse(args: &[String]) -> Result<Command, String> {
    let usage = || USAGE.to_string();
    let mut words = args.iter();
    let name = words.next().ok_or_else(usage)?.clone();
    let (mut target, mut days, mut reason, mut report) = (None, None, None, None);
    while let Some(word) = words.next() {
        match word.as_str() {
            "--days" => {
                let value = words.next().ok_or_else(usage)?;
                days = Some(match value.as_str() {
                    "7" => 7,
                    "30" => 30,
                    _ => return Err("--days は 7 か 30".to_string()),
                });
            }
            "--reason" => {
                let value = words.next().ok_or_else(usage)?;
                if !REASONS.contains(&value.as_str()) {
                    return Err(format!("知らない理由: {value}\n\n{USAGE}"));
                }
                reason = Some(value.clone());
            }
            "--report" => {
                let value = words.next().ok_or_else(usage)?;
                report = Some(value.parse().map_err(|_| usage())?);
            }
            other if target.is_none() && !other.starts_with('-') => target = Some(other.into()),
            _ => return Err(usage()),
        }
    }
    if report.is_some() && !["warn", "suspend", "ban"].contains(&name.as_str()) {
        return Err(usage());
    }
    let fits = match name.as_str() {
        "list" | "reports" | "count" => target.is_none() && days.is_none() && reason.is_none(),
        "report-data" | "close" => {
            // Here the one word is a report's number.
            report = target.as_ref().and_then(|n: &String| n.parse().ok());
            report.is_some() && days.is_none() && reason.is_none()
        }
        "status" | "lift" => target.is_some() && days.is_none() && reason.is_none(),
        "warn" | "ban" => target.is_some() && days.is_none() && reason.is_some(),
        "suspend" => target.is_some() && days.is_some() && reason.is_some(),
        _ => false,
    };
    if !fits {
        return Err(usage());
    }
    Ok(Command {
        name,
        target,
        days,
        reason,
        report,
    })
}

/// Who a command is about: their proven identities, and the account if
/// there still is one.
struct Person {
    identities: Vec<(String, String)>,
    user_id: Option<Uuid>,
}

async fn find_person(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    target: &str,
) -> Result<Option<Person>, sqlx::Error> {
    if target.starts_with("aid:ai:") {
        let user_id: Option<Uuid> =
            sqlx::query_scalar("SELECT user_id FROM agent_identities WHERE aid = $1")
                .bind(target)
                .fetch_optional(&mut **tx)
                .await?;
        let Some(user_id) = user_id else {
            return Ok(None);
        };
        let identities = sqlx::query_as(
            "SELECT provider, subject_hash FROM user_identities WHERE user_id = $1 \
             ORDER BY provider, subject_hash",
        )
        .bind(user_id)
        .fetch_all(&mut **tx)
        .await?;
        return Ok(Some(Person {
            identities,
            user_id: Some(user_id),
        }));
    }
    // For someone who has deleted the account: a report about them, or the
    // number `list` prints.
    let identity: Option<(String, String)> = if let Some(number) = target.strip_prefix("report:") {
        let Ok(number) = number.parse::<i64>() else {
            return Ok(None);
        };
        sqlx::query_as(
            "SELECT target_provider, target_subject_hash FROM reports \
             WHERE id = $1 AND target_provider IS NOT NULL",
        )
        .bind(number)
        .fetch_optional(&mut **tx)
        .await?
    } else {
        let Ok(id) = Uuid::parse_str(target) else {
            return Ok(None);
        };
        sqlx::query_as("SELECT provider, subject_hash FROM account_restrictions WHERE id = $1")
            .bind(id)
            .fetch_optional(&mut **tx)
            .await?
    };
    let Some(identity) = identity else {
        return Ok(None);
    };
    let user_id = sqlx::query_scalar(
        "SELECT user_id FROM user_identities WHERE provider = $1 AND subject_hash = $2",
    )
    .bind(&identity.0)
    .bind(&identity.1)
    .fetch_optional(&mut **tx)
    .await?;
    Ok(Some(Person {
        identities: vec![identity],
        user_id,
    }))
}

/// One line per past decision, newest first, and whether one stops the
/// person now ("suspend" or "ban").
async fn history(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    person: &Person,
) -> Result<(Vec<String>, Option<String>), sqlx::Error> {
    let (providers, subjects): (Vec<String>, Vec<String>) =
        person.identities.iter().cloned().unzip();
    let rows = sqlx::query(&format!(
        "SELECT r.level, r.reason, \
                EXTRACT(EPOCH FROM r.created_at)::bigint AS created_at, \
                EXTRACT(EPOCH FROM r.until)::bigint AS until, \
                EXTRACT(EPOCH FROM r.lifted_at)::bigint AS lifted_at, \
                COALESCE({STOPS_NOW}, FALSE) AS stops \
         FROM account_restrictions r \
         WHERE (r.provider, r.subject_hash) IN (SELECT * FROM UNNEST($1::text[], $2::text[])) \
         ORDER BY r.created_at DESC"
    ))
    .bind(&providers)
    .bind(&subjects)
    .fetch_all(&mut **tx)
    .await?;
    let mut current: Option<String> = None;
    let lines = rows
        .iter()
        .map(|row| {
            let level: String = row.get("level");
            let mut line = format!(
                "{}  {}（{}）",
                jst(row.get("created_at")),
                level_ja(&level),
                reason_ja(row.get("reason"))
            );
            if let Some(until) = row.get::<Option<i64>, _>("until") {
                line.push_str(&format!(" {} まで", jst(until)));
            }
            if let Some(lifted) = row.get::<Option<i64>, _>("lifted_at") {
                line.push_str(&format!(" → {} に解除", jst(lifted)));
            }
            if row.get::<bool, _>("stops") {
                line.push_str(" ← いま有効");
                if current.as_deref() != Some("ban") {
                    current = Some(level);
                }
            }
            line
        })
        .collect();
    Ok((lines, current))
}

/// Runs one operator command. Anything that changes a person's state shows
/// what it will do and waits for the command's name to be typed.
pub async fn run_command(
    pool: &PgPool,
    args: &[String],
    input: &mut impl BufRead,
    out: &mut impl Write,
) -> Result<(), String> {
    let command = parse(args)?;
    let db = |e: sqlx::Error| format!("DB のエラー: {e}");
    let io = |e: std::io::Error| format!("入出力のエラー: {e}");
    match (command.name.as_str(), command.report) {
        ("list", _) => return list(pool, out).await,
        ("reports", _) => return list_reports(pool, out).await,
        ("count", _) => return count_reports(pool, out).await,
        ("report-data", Some(number)) => return report_data(pool, number, out).await,
        ("close", Some(number)) => return close_report(pool, number, out).await,
        _ => {}
    }
    let target = command.target.as_deref().ok_or(USAGE)?;

    let mut tx = pool.begin().await.map_err(db)?;
    let person = find_person(&mut tx, target)
        .await
        .map_err(db)?
        .ok_or("見つかりません。アドレスか番号を確かめてください。")?;
    if person.identities.is_empty() {
        return Err("このアカウントには本人確認の記録がなく、止められません。".to_string());
    }
    if let Some(number) = command.report {
        let about: Option<(Option<String>, Option<String>)> = sqlx::query_as(
            "SELECT target_provider, target_subject_hash FROM reports \
             WHERE id = $1 AND closed_at IS NULL",
        )
        .bind(number)
        .fetch_optional(&mut *tx)
        .await
        .map_err(db)?;
        let same = about.and_then(|(provider, subject)| provider.zip(subject));
        if !same.is_some_and(|identity| person.identities.contains(&identity)) {
            return Err(format!(
                "通報 {number} は、この相手についての未対応の通報ではありません。"
            ));
        }
    }
    let (past, current) = history(&mut tx, &person).await.map_err(db)?;
    let (agents, cards): (i64, i64) = sqlx::query_as(
        "SELECT COUNT(*), COUNT(*) FILTER (WHERE share_enabled AND is_active) \
         FROM agents WHERE user_id = $1",
    )
    .bind(person.user_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(db)?;

    match person.user_id {
        Some(_) => writeln!(
            out,
            "相手      {target}（エージェントは全部で {agents} つ）"
        ),
        None => writeln!(out, "相手      {target}（退会済み）"),
    }
    .map_err(io)?;
    if past.is_empty() {
        writeln!(out, "これまで  記録なし").map_err(io)?;
    }
    for (n, line) in past.iter().enumerate() {
        let head = if n == 0 { "これまで" } else { "        " };
        writeln!(out, "{head}  {line}").map_err(io)?;
    }
    let name = command.name.as_str();
    if name == "status" {
        return Ok(());
    }
    match (name, current.as_deref()) {
        ("lift", None) => return Err("いまは止まっていません。".to_string()),
        ("warn", Some(_)) => return Err("すでに止まっています。".to_string()),
        ("suspend" | "ban", Some("ban")) => return Err("すでに BAN しています。".to_string()),
        _ => {}
    }

    let until = command
        .days
        .map(|days| Utc::now().timestamp() + days * 86_400);
    let after = match (name, until) {
        ("lift", _) => "停止・BAN を解く".to_string(),
        ("suspend", Some(until)) => format!(
            "一時停止 {} 日（{} まで）",
            command.days.unwrap_or_default(),
            jst(until)
        ),
        ("ban", _) => "BAN（期限なし。退会しても続く）".to_string(),
        _ => "注意（本人の画面に知らせる。使える機能は変わらない）".to_string(),
    };
    writeln!(out, "これから  {after}").map_err(io)?;
    if let Some(reason) = command.reason.as_deref() {
        writeln!(out, "理由      {}", reason_ja(reason)).map_err(io)?;
    }
    if matches!(name, "suspend" | "ban") {
        writeln!(
            out,
            "影響      すべてのエージェントから送信できなくなる\n          \
             公開中の名刺 {cards} 枚が見えなくなる（1 分ほどかかる）"
        )
        .map_err(io)?;
        if name == "ban" {
            writeln!(out, "          新しいメッセージを受け取れなくなる").map_err(io)?;
        }
    }
    // No transaction stays open while the operator reads this.
    tx.rollback().await.map_err(db)?;
    write!(out, "\n実行するには「{name}」と入力: ").map_err(io)?;
    out.flush().map_err(io)?;
    let mut answer = String::new();
    input.read_line(&mut answer).map_err(io)?;
    if answer.trim() != name {
        return Err("やめました。何も変えていません。".to_string());
    }

    let mut tx = pool.begin().await.map_err(db)?;
    for (provider, subject_hash) in &person.identities {
        // The login's lock: a ban and a first login do not cross.
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
            .bind(format!("identity:{provider}:{subject_hash}"))
            .execute(&mut *tx)
            .await
            .map_err(db)?;
        // A new stop replaces the one before it.
        if name != "warn" {
            sqlx::query(&format!(
                "UPDATE account_restrictions r SET lifted_at = NOW() \
                 WHERE r.provider = $1 AND r.subject_hash = $2 AND {STOPS_NOW}"
            ))
            .bind(provider)
            .bind(subject_hash)
            .execute(&mut *tx)
            .await
            .map_err(db)?;
        }
        if name != "lift" {
            sqlx::query(
                "INSERT INTO account_restrictions (provider, subject_hash, level, reason, until) \
                 VALUES ($1, $2, $3, $4, to_timestamp($5::bigint))",
            )
            .bind(provider)
            .bind(subject_hash)
            .bind(name)
            .bind(&command.reason)
            .bind(until)
            .execute(&mut *tx)
            .await
            .map_err(db)?;
        }
    }
    if let Some(number) = command.report {
        sqlx::query(
            "UPDATE reports SET closed_at = NOW(), result = $2 WHERE id = $1 AND closed_at IS NULL",
        )
        .bind(number)
        .bind(name)
        .execute(&mut *tx)
        .await
        .map_err(db)?;
    }
    tx.commit().await.map_err(db)?;
    let done = match name {
        "lift" => "解きました。".to_string(),
        "warn" => "知らせました。".to_string(),
        _ => format!("止めました。解くとき: lift {target}"),
    };
    writeln!(out, "{done}").map_err(io)?;
    if let Some(number) = command.report {
        writeln!(out, "通報 {number} を終えました。").map_err(io)?;
    }
    Ok(())
}

fn write_out(out: &mut impl Write, text: &str) -> Result<(), String> {
    out.write_all(text.as_bytes())
        .map_err(|e| format!("入出力のエラー: {e}"))
}

/// SQL: how many people reported the target of the report `r`. Only sets
/// the order to look at things in, never a decision (docs/51 §3.5).
const REPORTERS: &str = "GREATEST(1, (SELECT COUNT(DISTINCT o.reporter_user_id) FROM reports o \
     WHERE o.target_aid = r.target_aid \
        OR (o.target_provider = r.target_provider \
            AND o.target_subject_hash = r.target_subject_hash)))";

async fn list_reports(pool: &PgPool, out: &mut impl Write) -> Result<(), String> {
    let rows = sqlx::query(&format!(
        "SELECT * FROM (SELECT r.id, r.reason, {REPORTERS} AS reporters, \
                EXTRACT(EPOCH FROM r.received_at)::bigint AS received_at, \
                EXTRACT(EPOCH FROM r.received_at + CASE WHEN r.reason IN ('fraud', 'illegal') \
                    THEN INTERVAL '1 day' ELSE INTERVAL '7 days' END - NOW())::bigint AS left_secs \
         FROM reports r WHERE r.closed_at IS NULL) open ORDER BY left_secs"
    ))
    .fetch_all(pool)
    .await
    .map_err(|e| format!("DB のエラー: {e}"))?;
    if rows.is_empty() {
        return write_out(out, "未対応の通報はありません。\n");
    }
    let mut text = String::new();
    for row in rows {
        let hours = row.get::<i64, _>("left_secs").div_euclid(3600);
        let due = match hours {
            ..=-1 => "目安を過ぎています".to_string(),
            0..=47 => format!("あと {hours} 時間"),
            _ => format!("あと {} 日", hours / 24),
        };
        text.push_str(&format!(
            "{}  {}  {}  通報した人 {} 人  {due}\n",
            row.get::<i64, _>("id"),
            jst(row.get("received_at")),
            reason_ja(row.get("reason")),
            row.get::<i64, _>("reporters"),
        ));
    }
    text.push_str("\n中身を開く: scripts/nexus-mod show <番号>\n");
    write_out(out, &text)
}

/// For the daily check (report-watch.yml): a number and a day, no more.
async fn count_reports(pool: &PgPool, out: &mut impl Write) -> Result<(), String> {
    let (count, oldest): (i64, Option<i64>) = sqlx::query_as(
        "SELECT COUNT(*), EXTRACT(EPOCH FROM MIN(received_at))::bigint \
         FROM reports WHERE closed_at IS NULL",
    )
    .fetch_one(pool)
    .await
    .map_err(|e| format!("DB のエラー: {e}"))?;
    let day = oldest.map(|at| jst(at)[..10].to_string());
    write_out(
        out,
        &format!("OPEN_REPORTS {count} {}\n", day.as_deref().unwrap_or("-")),
    )
}

async fn close_report(pool: &PgPool, number: i64, out: &mut impl Write) -> Result<(), String> {
    let closed = sqlx::query(
        "UPDATE reports SET closed_at = NOW(), result = 'none' WHERE id = $1 AND closed_at IS NULL",
    )
    .bind(number)
    .execute(pool)
    .await
    .map_err(|e| format!("DB のエラー: {e}"))?;
    if closed.rows_affected() == 0 {
        return Err("その番号の、未対応の通報はありません。".to_string());
    }
    write_out(
        out,
        &format!("通報 {number} を、何もせずに終えました。中身は 30 日後に消えます。\n"),
    )
}

/// One report as a single line for scripts/nexus_reports.mjs, which opens
/// it on the operator's computer. Base64, so nothing in it reaches a
/// terminal as it is.
async fn report_data(pool: &PgPool, number: i64, out: &mut impl Write) -> Result<(), String> {
    let db = |e: sqlx::Error| format!("DB のエラー: {e}");
    let mut tx = pool.begin().await.map_err(db)?;
    let row = sqlx::query(&format!(
        "SELECT r.reason, r.target_aid, r.target_provider, r.target_subject_hash, r.sealed, \
                r.evidence, r.closed_at IS NOT NULL AS closed, {REPORTERS} AS reporters, \
                EXTRACT(EPOCH FROM r.received_at)::bigint AS received_at, \
                a.id IS NOT NULL AS here, a.owner_name, a.label \
         FROM reports r LEFT JOIN agent_identities i ON i.aid = r.target_aid \
         LEFT JOIN agents a ON a.id = i.agent_id WHERE r.id = $1"
    ))
    .bind(number)
    .fetch_optional(&mut *tx)
    .await
    .map_err(db)?
    .ok_or("その番号の通報はありません。")?;
    let identities = row
        .get::<Option<String>, _>("target_provider")
        .zip(row.get::<Option<String>, _>("target_subject_hash"));
    let person = Person {
        identities: identities.into_iter().collect(),
        user_id: None,
    };
    let (past, _) = history(&mut tx, &person).await.map_err(db)?;
    let data = serde_json::json!({
        "id": number,
        "reason": row.get::<String, _>("reason"),
        "reason_ja": reason_ja(row.get("reason")),
        "received_at": jst(row.get("received_at")),
        "closed": row.get::<bool, _>("closed"),
        "reporters": row.get::<i64, _>("reporters"),
        "target_aid": row.get::<String, _>("target_aid"),
        "target_here": row.get::<bool, _>("here"),
        "target_owner_name": row.get::<Option<String>, _>("owner_name"),
        "target_label": row.get::<Option<String>, _>("label"),
        "history": past,
        "sealed": row.get::<Option<String>, _>("sealed"),
        "evidence": row.get::<Option<serde_json::Value>, _>("evidence"),
    });
    let line = base64::engine::general_purpose::STANDARD.encode(data.to_string());
    write_out(out, &format!("REPORT:{line}:END\n"))
}

async fn list(pool: &PgPool, out: &mut impl Write) -> Result<(), String> {
    let rows = sqlx::query(&format!(
        "SELECT r.id, r.level, r.reason, \
                EXTRACT(EPOCH FROM r.created_at)::bigint AS created_at, \
                EXTRACT(EPOCH FROM r.until)::bigint AS until, \
                EXISTS (SELECT 1 FROM user_identities i \
                        WHERE i.provider = r.provider AND i.subject_hash = r.subject_hash) AS here \
         FROM account_restrictions r WHERE {STOPS_NOW} ORDER BY r.created_at DESC"
    ))
    .fetch_all(pool)
    .await
    .map_err(|e| format!("DB のエラー: {e}"))?;
    let mut text = String::new();
    if rows.is_empty() {
        text.push_str("いま止めている人はいません。\n");
    }
    for row in rows {
        let until = row
            .get::<Option<i64>, _>("until")
            .map(|at| format!(" {} まで", jst(at)))
            .unwrap_or_default();
        let gone = if row.get::<bool, _>("here") {
            ""
        } else {
            "（退会済み）"
        };
        text.push_str(&format!(
            "{}  {}  {}（{}）{until}{gone}\n",
            row.get::<Uuid, _>("id"),
            jst(row.get("created_at")),
            level_ja(row.get("level")),
            reason_ja(row.get("reason")),
        ));
    }
    out.write_all(text.as_bytes())
        .map_err(|e| format!("入出力のエラー: {e}"))
}

/// `nexusinbox-api moderate …`, on the API machine with its DATABASE_URL.
pub async fn run_cli(args: &[String]) -> Result<(), String> {
    parse(args)?;
    let url = std::env::var("DATABASE_URL").map_err(|_| "DATABASE_URL がありません。")?;
    let pool = PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(Duration::from_secs(DB_CONNECT_TIMEOUT_SECS))
        .connect(&url)
        .await
        // The error can carry the host and user: not on the screen.
        .map_err(|_| "DB につながりませんでした。".to_string())?;
    run_command(
        &pool,
        args,
        &mut std::io::stdin().lock(),
        &mut std::io::stdout(),
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(line: &str) -> Vec<String> {
        line.split_whitespace().map(str::to_string).collect()
    }

    #[test]
    fn commands_need_exactly_what_they_use() {
        for ok in [
            "list",
            "status aid:ai:x",
            "lift aid:ai:x",
            "warn aid:ai:x --reason spam",
            "suspend aid:ai:x --days 7 --reason harassment",
            "ban --reason fraud aid:ai:x",
            "ban report:12 --reason fraud --report 12",
            "reports",
            "count",
            "close 12",
            "report-data 12",
        ] {
            assert!(parse(&args(ok)).is_ok(), "{ok}");
        }
        for bad in [
            "",
            "list aid:ai:x",
            "status",
            "ban aid:ai:x",
            "ban aid:ai:x --days 7 --reason fraud",
            "suspend aid:ai:x --reason spam",
            "suspend aid:ai:x --days 365 --reason spam",
            "warn aid:ai:x --reason rude",
            "warn aid:ai:x aid:ai:y --reason spam",
            "delete aid:ai:x",
            "close",
            "close aid:ai:x",
            "lift aid:ai:x --report 12",
            "ban aid:ai:x --reason fraud --report x",
        ] {
            assert!(parse(&args(bad)).is_err(), "{bad}");
        }
    }

    #[test]
    fn times_are_japan_time() {
        assert_eq!(jst(1_798_952_400), "2027-01-03 14:00");
    }
}
