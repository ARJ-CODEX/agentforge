//! AgentForge Rust core by A.R.J.
//!
//! Phase 1 (shadow): pure, stateless permission / redaction / digest /
//! command-risk functions mirrored from `core.js`. JavaScript stays
//! authoritative; this crate is compared against it by a differential
//! harness and must never widen a permission on its own. No external
//! crates, so the whole surface is auditable in this one file.

const REDACTED: &str = "[redacted-secret]";

fn lower_chars(s: &str) -> Vec<char> {
    s.chars().flat_map(|c| c.to_lowercase()).collect()
}
fn lower(s: &str) -> String {
    s.chars().flat_map(|c| c.to_lowercase()).collect()
}

/// Mirror of JS `globMatch`: `*` = within a path segment, `**` = across
/// segments, `**/` = zero or more directories, `?` = one non-separator
/// char, case-insensitive, with the same length/star-count guards.
pub fn glob_match(pattern: &str, value: &str) -> bool {
    if pattern == "*" {
        return true;
    }
    // JS guards use UTF-16 length; char count is a close, safe bound.
    if pattern.is_empty() || pattern.chars().count() > 1024 || value.chars().count() > 8192 {
        return false;
    }
    if pattern.matches('*').count() > 64 {
        return false;
    }
    let p: Vec<char> = if pattern.is_ascii() {
        pattern.bytes().map(|b| b.to_ascii_lowercase() as char).collect()
    } else {
        lower_chars(pattern)
    };
    let v: Vec<char> = if value.is_ascii() {
        value.bytes().map(|b| b.to_ascii_lowercase() as char).collect()
    } else {
        lower_chars(value)
    };
    if !p.contains(&'*') && !p.contains(&'?') {
        return p == v;
    }
    if pattern.ends_with("/**") {
        let head = &pattern[..pattern.len() - 3];
        if !head.contains('*') && !head.contains('?') {
            let dir = lower(head);
            let val = lower(value);
            return val == dir || val.starts_with(&format!("{dir}/"));
        }
    }
    // Tokenize like the JS regex builder, then DP match (no backtracking
    // blow-up on hostile patterns).
    #[derive(Clone, Copy, PartialEq)]
    enum Tok {
        Lit(char),
        Star,      // [^/\\]*
        StarStar,  // .*
        DirStar,   // (?:.*/)?
        Quest,     // [^/\\]
    }
    let mut toks: Vec<Tok> = Vec::new();
    let mut i = 0;
    while i < p.len() {
        match p[i] {
            '*' => {
                if i + 1 < p.len() && p[i + 1] == '*' {
                    if i + 2 < p.len() && p[i + 2] == '/' {
                        toks.push(Tok::DirStar);
                        i += 3;
                    } else {
                        toks.push(Tok::StarStar);
                        i += 2;
                    }
                } else {
                    toks.push(Tok::Star);
                    i += 1;
                }
            }
            '?' => {
                toks.push(Tok::Quest);
                i += 1;
            }
            c => {
                toks.push(Tok::Lit(c));
                i += 1;
            }
        }
    }
    // dp[t][j] = toks[t..] matches v[j..]; iterate backwards.
    let (nt, nv) = (toks.len(), v.len());
    let mut next = vec![false; nv + 1];
    let mut cur = vec![false; nv + 1];
    next[nv] = true;
    for t in (0..nt).rev() {
        for j in (0..=nv).rev() {
            cur[j] = match toks[t] {
                Tok::Lit(c) => j < nv && v[j] == c && next[j + 1],
                Tok::Quest => j < nv && v[j] != '/' && v[j] != '\\' && next[j + 1],
                Tok::Star => {
                    next[j] || (j < nv && v[j] != '/' && v[j] != '\\' && cur[j + 1])
                }
                Tok::StarStar => next[j] || (j < nv && cur[j + 1]),
                Tok::DirStar => {
                    next[j]
                        || (j < nv && {
                            // consume up to and including some '/'
                            let mut k = j;
                            let mut ok = false;
                            while k < nv {
                                if v[k] == '/' && next[k + 1] {
                                    ok = true;
                                    break;
                                }
                                k += 1;
                            }
                            ok
                        })
                }
            };
        }
        std::mem::swap(&mut next, &mut cur);
    }
    next[0]
}

fn percent_decode_once(s: &str) -> Option<String> {
    let bytes = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    let hex = |b: u8| -> Option<u8> {
        match b {
            b'0'..=b'9' => Some(b - b'0'),
            b'a'..=b'f' => Some(b - b'a' + 10),
            b'A'..=b'F' => Some(b - b'A' + 10),
            _ => None,
        }
    };
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return None;
            }
            let hi = hex(bytes[i + 1])?;
            let lo = hex(bytes[i + 2])?;
            out.push(hi * 16 + lo);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    // decodeURIComponent throws on malformed UTF-8.
    String::from_utf8(out).ok()
}

const SECRET_EXTS: [&str; 11] = [
    "pem", "key", "p12", "pfx", "keystore", "jks", "keytab", "ovpn", "wallet", "", "",
];

fn secret_variant(item: &str) -> bool {
    let v = lower(item);
    // (^|/)(\.ssh|\.aws|\.gnupg|\.kube)(/|$)
    for dir in [".ssh", ".aws", ".gnupg", ".kube"] {
        if v == dir
            || v.starts_with(&format!("{dir}/"))
            || v.contains(&format!("/{dir}/"))
            || v.ends_with(&format!("/{dir}"))
        {
            return true;
        }
    }
    // isSecretCodePath: (^|/)\.git/ or CODE_SECRET_PATH (checked via the
    // same basename rules below plus .git segment).
    if v.starts_with(".git/") || v.contains("/.git/") {
        return true;
    }
    // (^|[/\\._-])(credentials?|secrets?)($|[/\\._-])
    for word in ["credential", "credentials", "secret", "secrets"] {
        let mut from = 0;
        while let Some(pos) = v[from..].find(word) {
            let start = from + pos;
            let end = start + word.len();
            let before_ok = start == 0
                || matches!(v.as_bytes()[start - 1], b'/' | b'\\' | b'.' | b'_' | b'-');
            let after_ok = end == v.len()
                || matches!(v.as_bytes()[end], b'/' | b'\\' | b'.' | b'_' | b'-');
            if before_ok && after_ok {
                return true;
            }
            from = start + 1;
        }
    }
    // Basename rules: (^|[/\\])(\.env(\..*)?|\.envrc|id_(rsa|... )(\.pub)?|
    // .*\.(pem|key|...))$  -- anchored at end, basename after last / or \
    let base = v.rsplit(['/', '\\']).next().unwrap_or(&v);
    if base == ".env" || base.starts_with(".env.") || base == ".envrc" {
        return true;
    }
    for id in ["id_rsa", "id_ed25519", "id_ecdsa", "id_dsa"] {
        if base == id || base == format!("{id}.pub") {
            return true;
        }
    }
    if let Some(dot) = base.rfind('.') {
        let ext = &base[dot + 1..];
        if SECRET_EXTS[..9].contains(&ext) && dot > 0 {
            return true;
        }
    }
    // CODE_SECRET_PATH (isSecretCodePath), segment-oriented.
    if v.ends_with(".docker/config.json") || v == ".docker/config.json" {
        return true;
    }
    let segments: Vec<&str> = v.split('/').collect();
    for (seg_idx, seg) in segments.iter().enumerate() {
        let seg = *seg;
        let is_last = seg_idx + 1 == segments.len();
        if seg.starts_with("kubeconfig")
            || seg.starts_with("credentials")
            || (is_last
                && (matches!(seg, ".npmrc" | ".pypirc" | ".netrc" | "wallet.dat")
                    || seg == "secret"
                    || seg == "secrets"
                    || seg.starts_with("secret.")
                    || seg.starts_with("secrets.")
                    || seg.ends_with(".tfstate")
                    || seg.ends_with(".tfstate.backup")
                    || seg.ends_with(".env")))
        {
            return true;
        }
        for id in ["id_rsa", "id_ed25519", "id_ecdsa", "id_dsa"] {
            if seg.starts_with(id) {
                return true;
            }
        }
        let squashed: String = seg.chars().filter(|c| *c != '-' && *c != '_').collect();
        if ["apikey", "accesstoken", "authtoken", "privatekey"]
            .iter()
            .any(|w| squashed.contains(w))
        {
            return true;
        }
        if is_last
            && (seg.starts_with("service-account") || seg.starts_with("service_account"))
            && seg.ends_with(".json")
        {
            return true;
        }
        for stem in ["token", "tokens", "auth", "passwd", "password"] {
            for ext in ["json", "yaml", "yml", "toml", "ini", "txt", "env"] {
                if is_last && seg == format!("{stem}.{ext}") {
                    return true;
                }
            }
        }
    }
    false
}

/// Mirror of JS `isSecretResource`.
pub fn is_secret_resource(resource: &str) -> bool {
    let mut value = resource.trim().to_string();
    if value.is_empty() {
        return false;
    }
    for _ in 0..3 {
        match percent_decode_once(&value) {
            Some(decoded) if decoded != value => value = decoded,
            _ => break,
        }
    }
    let value = value.replace('\\', "/");
    let value = value.trim_end_matches('/').to_string();
    let v2 = value.trim_end_matches(['.', ' ']).to_string();
    let v3 = match value.rfind(':') {
        Some(pos) if !value[pos..].contains('/') => value[..pos].to_string(),
        _ => value.clone(),
    };
    [value, v2, v3].iter().any(|item| secret_variant(item))
}

#[derive(Clone, Debug, PartialEq)]
pub struct Rule {
    pub action: String,
    pub resource: String,
    pub effect: String,
    pub exact: bool,
}

fn js_trim(s: &str) -> &str {
    s.trim()
}
fn slice_chars(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

/// Mirror of JS `normalizePermissionRule` for already-extracted fields.
/// `resource_present` is false when the raw rule had no resource/pattern/path.
pub fn normalize_rule(
    action_raw: &str,
    resource_raw: Option<&str>,
    effect_raw_in: &str,
    exact: bool,
) -> Option<Rule> {
    let action = slice_chars(js_trim(action_raw), 64);
    let resource = {
        let r = slice_chars(js_trim(resource_raw.unwrap_or("*")), 512);
        if r.is_empty() {
            "*".to_string()
        } else {
            r
        }
    };
    let effect_raw = lower(js_trim(effect_raw_in));
    let deny_synonym = matches!(
        effect_raw.as_str(),
        "deny" | "denied" | "denny" | "block" | "blocked" | "forbid" | "forbidden"
            | "reject" | "rejected" | "refuse" | "refused" | "never"
    );
    let mut effect: Option<&str> = if ["allow", "ask", "deny"].contains(&effect_raw.as_str()) {
        Some(match effect_raw.as_str() {
            "allow" => "allow",
            "ask" => "ask",
            _ => "deny",
        })
    } else if deny_synonym {
        Some("deny")
    } else {
        None
    };
    if effect == Some("allow")
        && resource_raw.map(|r| js_trim(r).is_empty()).unwrap_or(true)
    {
        effect = Some("ask");
    }
    let effect = effect?;
    if action.is_empty()
        || !action
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | ':' | '*' | '-'))
    {
        return None;
    }
    if resource.contains(['\0', '\r', '\n']) {
        return None;
    }
    Some(Rule {
        action,
        resource,
        effect: effect.to_string(),
        exact,
    })
}

pub struct RawRule {
    pub action: String,
    pub resource: Option<String>,
    pub effect: String,
    pub exact: bool,
    pub is_object: bool,
}

fn normalize_one(raw: &RawRule) -> Option<Rule> {
    if let Some(rule) = normalize_rule(
        &raw.action,
        raw.resource.as_deref(),
        &raw.effect,
        raw.exact,
    ) {
        return Some(rule);
    }
    if raw.is_object {
        let e = lower(js_trim(&raw.effect));
        if ["deny", "denied", "denny", "block", "forbid", "reject", "refuse", "never"]
            .iter()
            .any(|w| e.contains(w))
        {
            return Some(Rule {
                action: "*".into(),
                resource: "*".into(),
                effect: "deny".into(),
                exact: false,
            });
        }
    }
    None
}

/// Mirror of JS `normalizePermissionRules`, including the H-A fix:
/// restrictions are never dropped in favour of allows when capping.
pub fn normalize_rules(raw_rules: &[RawRule], cap: i64) -> Vec<Rule> {
    let limit = {
        let c = cap.clamp(0, 2000);
        if c == 0 {
            500
        } else {
            c as usize
        }
    };
    let (mut allows, mut asks, mut denies) = (Vec::new(), Vec::new(), Vec::new());
    let mut total = 0usize;
    for raw in raw_rules {
        if let Some(rule) = normalize_one(raw) {
            total += 1;
            let bucket = match rule.effect.as_str() {
                "deny" => &mut denies,
                "ask" => &mut asks,
                _ => &mut allows,
            };
            if bucket.len() < limit {
                bucket.push(rule);
            }
        }
    }
    if total <= limit {
        return raw_rules.iter().filter_map(normalize_one).collect();
    }
    if denies.len() >= limit {
        return vec![Rule {
            action: "*".into(),
            resource: "*".into(),
            effect: "deny".into(),
            exact: false,
        }];
    }
    let restrictions: Vec<Rule> = asks.into_iter().chain(denies.iter().cloned()).collect();
    if restrictions.len() >= limit {
        let mut out = vec![Rule {
            action: "*".into(),
            resource: "*".into(),
            effect: "ask".into(),
            exact: false,
        }];
        out.extend(denies);
        out.truncate(limit);
        return out;
    }
    let keep = limit - restrictions.len();
    allows.truncate(keep);
    allows.extend(restrictions);
    allows
}

/// Mirror of JS `evaluatePermission` (effect + secret flag; the matched
/// rule index is returned for parity checks).
pub fn evaluate_permission(
    raw_rules: &[RawRule],
    action: &str,
    resource: &str,
    fallback: &str,
) -> (String, bool, Option<usize>) {
    let clean = normalize_rules(raw_rules, 2000);
    let act = lower(&slice_chars(action, 64));
    let res = {
        let r = slice_chars(resource, 1024);
        if r.is_empty() {
            "*".to_string()
        } else {
            r
        }
    };
    let res_lower = lower(&res);
    let mut decision: Option<usize> = None;
    for (idx, rule) in clean.iter().enumerate() {
        if rule.action != act && rule.action != "*" && !glob_match(&rule.action, &act) {
            continue;
        }
        let pattern = &rule.resource;
        let dir_glob = pattern.ends_with("/**")
            && !pattern[..pattern.len() - 3].contains('*')
            && !pattern[..pattern.len() - 3].contains('?');
        let matched = if rule.exact {
            lower(pattern) == res_lower
        } else if pattern == "*" {
            true
        } else if dir_glob {
            let dir = lower(&pattern[..pattern.len() - 3]);
            res_lower == dir || res_lower.starts_with(&format!("{dir}/"))
        } else if !pattern.contains('*') && !pattern.contains('?') {
            lower(pattern) == res_lower
        } else {
            glob_match(pattern, &res)
        };
        if matched {
            decision = Some(idx);
        }
    }
    let secret = is_secret_resource(&res);
    if secret
        && !matches!(decision, Some(i) if clean[i].effect == "allow" && clean[i].resource == res)
    {
        return ("deny".into(), true, decision);
    }
    if let Some(i) = decision {
        return (clean[i].effect.clone(), secret, decision);
    }
    let effect = if ["allow", "ask", "deny"].contains(&fallback) {
        fallback
    } else {
        "ask"
    };
    (effect.into(), secret, None)
}

/// Hash half of JS `argsDigest`: same 4-lane imul mix over UTF-16 code
/// units of the (already redacted, stably stringified) text.
pub fn digest_text(text: &str) -> String {
    let (mut h1, mut h2, mut h3, mut h4): (i32, i32, i32, i32) =
        (0xdeadbeefu32 as i32, 0x41c6ce57, 0x9e3779b9u32 as i32, 0x85ebca6bu32 as i32);
    for unit in text.encode_utf16() {
        let ch = unit as i32;
        h1 = (h1 ^ ch).wrapping_mul(2654435761u32 as i32);
        h2 = (h2 ^ ch).wrapping_mul(1597334677);
        h3 = (h3 ^ ch).wrapping_mul(2246822507u32 as i32);
        h4 = (h4 ^ ch).wrapping_mul(3266489909u32 as i32);
    }
    let mix = |a: i32, b: i32| -> i32 {
        (a ^ ((a as u32 >> 16) as i32)).wrapping_mul(2246822507u32 as i32)
            ^ (b ^ ((b as u32 >> 13) as i32)).wrapping_mul(3266489909u32 as i32)
    };
    [mix(h1, h2), mix(h2, h3), mix(h3, h4), mix(h4, h1)]
        .iter()
        .map(|h| format!("{:08x}", *h as u32))
        .collect()
}

// ---------- redaction (mirror of JS redactCodeSecrets, same pass order) ----------

fn is_word(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}
fn find_ci(hay: &[u8], needle: &str, from: usize) -> Option<usize> {
    let n = needle.as_bytes();
    if n.is_empty() || hay.len() < n.len() || from > hay.len() - n.len() {
        return None;
    }
    let first = n[0].to_ascii_lowercase();
    let last_start = hay.len() - n.len();
    let mut i = from;
    while i <= last_start {
        // Skip to the next candidate first byte (either case).
        match hay[i..=last_start]
            .iter()
            .position(|b| b.to_ascii_lowercase() == first)
        {
            Some(offset) => i += offset,
            None => return None,
        }
        if hay[i..i + n.len()].eq_ignore_ascii_case(n) {
            return Some(i);
        }
        i += 1;
    }
    None
}
/// Replace non-overlapping matches found by `scan` (returns
/// (match_start, match_end, replacement)) scanning left to right.
fn replace_pass<F>(text: &str, mut scan: F) -> String
where
    F: FnMut(&[u8], usize) -> Option<(usize, usize, String)>,
{
    let bytes = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut pos = 0usize;
    while pos < bytes.len() {
        match scan(bytes, pos) {
            Some((start, end, replacement)) if start >= pos && end > start => {
                out.push_str(&text[pos..start]);
                out.push_str(&replacement);
                pos = end;
            }
            _ => break,
        }
    }
    out.push_str(&text[pos..]);
    out
}
fn run_len(bytes: &[u8], mut i: usize, pred: impl Fn(u8) -> bool) -> usize {
    while i < bytes.len() && pred(bytes[i]) {
        i += 1;
    }
    i
}
fn boundary_before(bytes: &[u8], i: usize) -> bool {
    i == 0 || !is_word(bytes[i - 1])
}
fn boundary_after(bytes: &[u8], i: usize) -> bool {
    i >= bytes.len() || !is_word(bytes[i])
}

pub fn redact_code_secrets(text: &str) -> String {
    let mut s = text.to_string();
    // 1. PEM private key blocks.
    s = replace_pass(&s, |b, from| {
        let mut search = from;
        loop {
            let start = find_ci(b, "-----BEGIN ", search)?;
            let mut i = start + 11;
            let class_start = i;
            while i < b.len() && (b[i].is_ascii_uppercase() || b[i] == b' ') && i - class_start < 40 {
                i += 1;
            }
            // [A-Z ]{0,40} then literal PRIVATE KEY-----
            let mut matched = None;
            for k in class_start..=i {
                if b[k..].starts_with(b"PRIVATE KEY-----") {
                    matched = Some(k + 16);
                    break;
                }
            }
            if let Some(body_start) = matched {
                let end = match find_ci(b, "-----END ", body_start) {
                    Some(e) => {
                        let mut j = e + 9;
                        while j < b.len() && (b[j].is_ascii_uppercase() || b[j] == b' ') {
                            j += 1;
                        }
                        if b[j..].starts_with(b"PRIVATE KEY-----") {
                            j + 16
                        } else {
                            b.len()
                        }
                    }
                    None => b.len(),
                };
                return Some((start, end, REDACTED.into()));
            }
            search = start + 1;
        }
    });
    // 2. Webhook URLs.
    s = replace_pass(&s, |b, from| {
        let mut search = from;
        loop {
            let http = find_ci(b, "http", search)?;
            let rest = &b[http..];
            let scheme_len = if rest.len() > 8 && rest[..8].eq_ignore_ascii_case(b"https://") {
                8
            } else if rest.len() > 7 && rest[..7].eq_ignore_ascii_case(b"http://") {
                7
            } else {
                search = http + 1;
                continue;
            };
            let run_end = run_len(b, http + scheme_len, |c| {
                !c.is_ascii_whitespace() && c != b'"' && c != b'\''
            });
            let run = &b[http..run_end];
            if find_ci(run, "webhook", 0).is_some() || find_ci(run, "hooks.", 0).is_some() {
                return Some((http, run_end, REDACTED.into()));
            }
            search = http + 1;
        }
    });
    // 3. Telegram-style bot tokens \b\d{6,12}:[A-Za-z0-9_-]{30,}\b
    s = replace_pass(&s, |b, from| {
        let mut i = from;
        while i < b.len() {
            if b[i].is_ascii_digit() && boundary_before(b, i) {
                let d_end = run_len(b, i, |c| c.is_ascii_digit());
                let digits = d_end - i;
                if (6..=12).contains(&digits) && d_end < b.len() && b[d_end] == b':' {
                    let t_end = run_len(b, d_end + 1, |c| {
                        c.is_ascii_alphanumeric() || c == b'_' || c == b'-'
                    });
                    if t_end - (d_end + 1) >= 30 && boundary_after(b, t_end) {
                        return Some((i, t_end, REDACTED.into()));
                    }
                }
                i = d_end;
            } else {
                i += 1;
            }
        }
        None
    });
    // 4/5/6. Known token prefixes and JWTs.
    const PREFIXES: &[(&str, usize, bool)] = &[
        // (prefix, min tail length, tail charset includes '-')
        ("ya29.", 10, true),
        ("sk-ant-", 16, true),
        ("sk-", 16, true),
        ("github_pat_", 20, false),
        ("glpat-", 16, true),
        ("AIza", 30, true),
        ("npm_", 30, false),
        ("pypi-", 20, true),
        ("hf_", 30, false),
        ("dop_v1_", 32, false),
    ];
    s = replace_pass(&s, |b, from| {
        let mut best: Option<(usize, usize)> = None;
        let consider = |best: &mut Option<(usize, usize)>, cand: (usize, usize)| {
            if best.map(|(s0, _)| cand.0 < s0).unwrap_or(true) {
                *best = Some(cand);
            }
        };
        for (prefix, min_tail, dash) in PREFIXES {
            let mut search = from;
            while let Some(start) = find_ci(b, prefix, search) {
                // JS patterns are case-sensitive for these prefixes.
                if &b[start..start + prefix.len()] != prefix.as_bytes() {
                    search = start + 1;
                    continue;
                }
                if boundary_before(b, start) {
                    let tail_start = start + prefix.len();
                    let end = run_len(b, tail_start, |c| {
                        c.is_ascii_alphanumeric() || c == b'_' || (*dash && c == b'-')
                    });
                    if end - tail_start >= *min_tail && boundary_after(b, end) {
                        consider(&mut best, (start, end));
                        break;
                    }
                }
                search = start + 1;
            }
        }
        // gh[pousr]_ tail>=20 word chars; AKIA + 16 [0-9A-Z]; xox[baprs]- tail>=10
        let mut i = from;
        while i + 4 <= b.len() {
            if boundary_before(b, i) {
                if b[i] == b'g' && b[i + 1] == b'h' && matches!(b[i + 2], b'p' | b'o' | b'u' | b's' | b'r') && b[i + 3] == b'_' {
                    let end = run_len(b, i + 4, is_word);
                    if end - (i + 4) >= 20 && boundary_after(b, end) {
                        consider(&mut best, (i, end));
                    }
                }
                if &b[i..i + 4] == b"AKIA" {
                    let end = run_len(b, i + 4, |c| c.is_ascii_digit() || c.is_ascii_uppercase());
                    if end - (i + 4) >= 16 {
                        let e = i + 20;
                        if boundary_after(b, e) {
                            consider(&mut best, (i, e));
                        }
                    }
                }
                if &b[i..i + 3] == b"xox" && matches!(b[i + 3], b'b' | b'a' | b'p' | b'r' | b's') && i + 4 < b.len() && b[i + 4] == b'-' {
                    let end = run_len(b, i + 5, |c| c.is_ascii_alphanumeric() || c == b'-');
                    if end - (i + 5) >= 10 && boundary_after(b, end) {
                        consider(&mut best, (i, end));
                    }
                }
                // JWT eyJ........
                if &b[i..i + 3] == b"eyJ" {
                    let seg = |j: usize| {
                        run_len(b, j, |c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
                    };
                    let e1 = seg(i + 3);
                    if e1 - i >= 11 && e1 < b.len() && b[e1] == b'.' {
                        let e2 = seg(e1 + 1);
                        if e2 - (e1 + 1) >= 8 && e2 < b.len() && b[e2] == b'.' {
                            let e3 = seg(e2 + 1);
                            if e3 - (e2 + 1) >= 4 && boundary_after(b, e3) {
                                consider(&mut best, (i, e3));
                            }
                        }
                    }
                }
            }
            i += 1;
        }
        best.map(|(start, end)| (start, end, REDACTED.into()))
    });
    // 7. Authorization: Bearer/Basic/Token <value>
    s = header_value_pass(&s, &["authorization"], true);
    // 8. Bare Bearer/Basic <value>
    s = replace_pass(&s, |b, from| {
        let mut search = from;
        loop {
            let mut found = None;
            for word in ["bearer", "basic"] {
                let mut pos = search;
                while let Some(p) = find_ci(b, word, pos) {
                    if boundary_before(b, p) {
                        if found.map(|f| p < f).unwrap_or(true) {
                            found = Some(p);
                        }
                        break;
                    }
                    pos = p + 1;
                }
            }
            let start = found?;
            let word_len = if b[start..].len() >= 6 && b[start..start + 6].eq_ignore_ascii_case(b"bearer") { 6 } else { 5 };
            let mut i = start + word_len;
            if i < b.len() && (b[i] == b' ' || b[i] == b'\t') {
                while i < b.len() && (b[i] == b' ' || b[i] == b'\t' || b[i] == b'\n' || b[i] == b'\r') {
                    i += 1;
                }
                let end = run_len(b, i, |c| {
                    c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'~' | b'+' | b'/' | b'=' | b'-')
                });
                if end - i >= 8 {
                    let keep = String::from_utf8_lossy(&b[start..start + word_len]).into_owned();
                    return Some((start, end, format!("{keep} {REDACTED}")));
                }
            }
            search = start + 1;
        }
    });
    // 9. Cookie / Set-Cookie: rest of line.
    s = replace_pass(&s, |b, from| {
        let mut search = from;
        loop {
            let mut found: Option<(usize, usize)> = None;
            for name in ["set-cookie", "cookie"] {
                if let Some(p) = find_ci(b, name, search) {
                    if found.map(|(f, _)| p < f).unwrap_or(true) {
                        found = Some((p, name.len()));
                    }
                }
            }
            let (start, name_len) = found?;
            // JS: ((?:cookie|set-cookie)\s*[:=]\s*)[^\r\n]+ -- the \s*
            // backtracks so a trailing space alone still counts as value.
            let mut i = start + name_len;
            while i < b.len() && (b[i] == b' ' || b[i] == b'\t') {
                i += 1;
            }
            if i < b.len() && (b[i] == b':' || b[i] == b'=') {
                let after_colon = i + 1;
                if after_colon < b.len() {
                    // \s* may cross newlines before the value.
                    let mut keep_end = after_colon;
                    while keep_end < b.len() && b[keep_end].is_ascii_whitespace() {
                        keep_end += 1;
                    }
                    let line_end = run_len(b, keep_end, |c| c != b'\r' && c != b'\n');
                    if line_end == keep_end {
                        // Only whitespace left: the value is the last
                        // space/tab before the trailing newline(s).
                        match (after_colon..keep_end)
                            .rev()
                            .find(|&k| matches!(b[k], b' ' | b'\t'))
                        {
                            Some(k) => {
                                let keep =
                                    String::from_utf8_lossy(&b[start..k]).into_owned();
                                return Some((start, k + 1, format!("{keep}{REDACTED}")));
                            }
                            None => {
                                search = start + 1;
                                continue;
                            }
                        }
                    }
                    let keep = String::from_utf8_lossy(&b[start..keep_end]).into_owned();
                    return Some((start, line_end, format!("{keep}{REDACTED}")));
                }
            }
            search = start + 1;
        }
    });
    // 10. x-api-key / api-key header values (>=6).
    s = header_value_pass(&s, &["x-api-key", "api-key"], false);
    // 11. URL userinfo password.
    s = replace_pass(&s, |b, from| {
        let mut search = from;
        loop {
            let sep = find_ci(b, "://", search)?;
            // scheme [a-z][a-z0-9+.-]{0,31} immediately before ://
            let mut scheme_start = sep;
            while scheme_start > 0 {
                let c = b[scheme_start - 1];
                if c.is_ascii_alphanumeric() || matches!(c, b'+' | b'.' | b'-') {
                    scheme_start -= 1;
                } else {
                    break;
                }
            }
            if scheme_start == sep || !b[scheme_start].is_ascii_alphabetic() || sep - scheme_start > 32 {
                search = sep + 1;
                continue;
            }
            let user_start = sep + 3;
            let user_end = run_len(b, user_start, |c| !matches!(c, b':' | b'@' | b'/') && !c.is_ascii_whitespace());
            if user_end == user_start || user_end >= b.len() || b[user_end] != b':' {
                search = sep + 1;
                continue;
            }
            // .+ greedy to last '@' on the line that yields host + (/|\s|$)
            let line_end = run_len(b, user_end + 1, |c| c != b'\n' && c != b'\r');
            let mut at = None;
            let mut j = line_end;
            while j > user_end + 1 {
                j -= 1;
                if b[j] == b'@' {
                    let host_end = run_len(b, j + 1, |c| c != b'@' && c != b'/' && !c.is_ascii_whitespace());
                    if host_end > j + 1
                        && (host_end == b.len() || b[host_end] == b'/' || b[host_end].is_ascii_whitespace())
                    {
                        at = Some((j, host_end));
                        break;
                    }
                }
            }
            match at {
                Some((at_pos, host_end)) => {
                    let keep_head = String::from_utf8_lossy(&b[scheme_start..=user_end]).into_owned();
                    let tail_end = if host_end < b.len() { host_end + 1 } else { host_end };
                    let keep_tail = String::from_utf8_lossy(&b[at_pos..tail_end]).into_owned();
                    return Some((scheme_start, tail_end, format!("{keep_head}{REDACTED}{keep_tail}")));
                }
                None => search = sep + 1,
            }
        }
    });
    // 12. Query-string secret params.
    s = replace_pass(&s, |b, from| {
        const PARAMS: &[&str] = &[
            "api_key", "api-key", "apikey", "access_token", "access-token",
            "refresh_token", "refresh-token", "auth", "authorization", "code",
            "key", "password", "passwd", "pwd", "secret", "session", "sig",
            "signature", "token",
        ];
        let mut i = from;
        while i < b.len() {
            if b[i] == b'?' || b[i] == b'&' {
                for param in PARAMS {
                    let p_start = i + 1;
                    if p_start + param.len() < b.len()
                        && b[p_start..p_start + param.len()].eq_ignore_ascii_case(param.as_bytes())
                        && b[p_start + param.len()] == b'='
                    {
                        let v_start = p_start + param.len() + 1;
                        let v_end = run_len(b, v_start, |c| c != b'&' && !c.is_ascii_whitespace());
                        if v_end > v_start {
                            let keep = String::from_utf8_lossy(&b[i..v_start]).into_owned();
                            return Some((i, v_end, format!("{keep}{REDACTED}")));
                        }
                    }
                }
            }
            i += 1;
        }
        None
    });
    // 13. x-auth-token / x-access-token / private-token values.
    s = header_value_pass(&s, &["x-auth-token", "x-access-token", "private-token"], false);
    // 14/15. keyName = value (quoted, then unquoted).
    s = key_value_pass(&s, true);
    s = key_value_pass(&s, false);
    s
}

/// After a header name: optional spaces, ':' or '=', optional spaces.
/// Returns (value_start, keep_end) where keep_end == value_start.
fn header_colon(b: &[u8], mut i: usize) -> Option<(usize, usize)> {
    // JS \s includes newlines on both sides of the colon.
    while i < b.len() && b[i].is_ascii_whitespace() {
        i += 1;
    }
    if i >= b.len() || (b[i] != b':' && b[i] != b'=') {
        return None;
    }
    i += 1;
    while i < b.len() && b[i].is_ascii_whitespace() {
        i += 1;
    }
    Some((i, i))
}

fn header_value_pass(s: &str, names: &[&str], auth_scheme: bool) -> String {
    let names: Vec<String> = names.iter().map(|n| n.to_string()).collect();
    replace_pass(s, move |b, from| {
        let mut search = from;
        loop {
            let mut found: Option<(usize, usize)> = None;
            for name in &names {
                if let Some(p) = find_ci(b, name, search) {
                    if found.map(|(f, _)| p < f).unwrap_or(true) {
                        found = Some((p, name.len()));
                    }
                }
            }
            let (start, name_len) = found?;
            if let Some((mut value_start, _)) = header_colon(b, start + name_len) {
                if auth_scheme {
                    let mut ok = false;
                    for scheme in ["bearer", "basic", "token"] {
                        if value_start + scheme.len() <= b.len()
                            && b[value_start..value_start + scheme.len()]
                                .eq_ignore_ascii_case(scheme.as_bytes())
                        {
                            let mut i = value_start + scheme.len();
                            if i < b.len() && b[i].is_ascii_whitespace() {
                                while i < b.len() && b[i].is_ascii_whitespace() {
                                    i += 1;
                                }
                                value_start = i;
                                ok = true;
                            }
                            break;
                        }
                    }
                    if !ok {
                        search = start + 1;
                        continue;
                    }
                    let end = run_len(b, value_start, |c| {
                        c.is_ascii_alphanumeric()
                            || matches!(c, b'.' | b'_' | b'~' | b'+' | b'/' | b'=' | b'-')
                    });
                    if end - value_start >= 8 {
                        let keep = String::from_utf8_lossy(&b[start..value_start]).into_owned();
                        return Some((start, end, format!("{keep}{REDACTED}")));
                    }
                } else {
                    let end = run_len(b, value_start, |c| {
                        !c.is_ascii_whitespace() && !matches!(c, b'"' | b'\'' | b',' | b';' | b'}' | b']')
                    });
                    let min = if names.iter().any(|n| n.contains("api-key")) { 6 } else { 1 };
                    if end - value_start >= min {
                        let keep = String::from_utf8_lossy(&b[start..value_start]).into_owned();
                        return Some((start, end, format!("{keep}{REDACTED}")));
                    }
                }
            }
            search = start + 1;
        }
    })
}

const KEY_WORDS: &[&str] = &[
    "api_key", "api-key", "api key", "apikey", "access_token", "access-token",
    "accesstoken", "auth_token", "auth-token", "refresh_token", "refresh-token",
    "client_secret", "client-secret", "clientsecret", "private_key",
    "private-key", "password", "passwd", "pwd", "secret", "credential", "token",
];

fn key_value_pass(s: &str, quoted: bool) -> String {
    replace_pass(s, move |b, from| {
        let search = from;
        loop {
            // Find earliest keyword occurrence that forms keyName [:=] value.
            let mut best: Option<(usize, usize, String)> = None;
            for word in KEY_WORDS {
                let mut pos = search;
                while let Some(kw) = find_ci(b, word, pos) {
                    // Expand [\w-]{0,40} on both sides.
                    let mut name_start = kw;
                    while name_start > 0
                        && kw - name_start < 40
                        && (is_word(b[name_start - 1]) || b[name_start - 1] == b'-')
                    {
                        name_start -= 1;
                    }
                    let mut name_end = kw + word.len();
                    while name_end < b.len()
                        && name_end - (kw + word.len()) < 40
                        && (is_word(b[name_end]) || b[name_end] == b'-')
                    {
                        name_end += 1;
                    }
                    let mut i = name_end;
                    if i < b.len() && (b[i] == b'"' || b[i] == b'\'') {
                        i += 1;
                    }
                    while i < b.len() && b[i].is_ascii_whitespace() {
                        i += 1;
                    }
                    if i < b.len() && (b[i] == b':' || b[i] == b'=') {
                        i += 1;
                        while i < b.len() && b[i].is_ascii_whitespace() {
                            i += 1;
                        }
                        let match_start = if name_start > 0
                            && (b[name_start - 1] == b'"' || b[name_start - 1] == b'\'')
                        {
                            name_start - 1
                        } else {
                            name_start
                        };
                        if quoted {
                            if i < b.len() && (b[i] == b'"' || b[i] == b'\'') {
                                let quote = b[i];
                                let mut j = i + 1;
                                let mut closed = None;
                                while j < b.len() {
                                    if b[j] == b'\\' {
                                        j += 2;
                                        continue;
                                    }
                                    if b[j] == quote {
                                        closed = Some(j + 1);
                                        break;
                                    }
                                    j += 1;
                                }
                                if let Some(end) = closed {
                                    let keep =
                                        String::from_utf8_lossy(&b[match_start..i]).into_owned();
                                    let cand = (match_start, end, format!("{keep}\"{REDACTED}\""));
                                    if best.as_ref().map(|(s0, _, _)| cand.0 < *s0).unwrap_or(true) {
                                        best = Some(cand);
                                    }
                                    break;
                                }
                            }
                        } else {
                            let end = run_len(b, i, |c| {
                                !c.is_ascii_whitespace()
                                    && !matches!(c, b'"' | b'\'' | b',' | b';' | b'}' | b']')
                            });
                            if end - i >= 6 {
                                let keep =
                                    String::from_utf8_lossy(&b[match_start..i]).into_owned();
                                let cand = (match_start, end, format!("{keep}{REDACTED}"));
                                if best.as_ref().map(|(s0, _, _)| cand.0 < *s0).unwrap_or(true) {
                                    best = Some(cand);
                                }
                                break;
                            }
                        }
                    }
                    pos = kw + 1;
                }
            }
            match best {
                Some(cand) => return Some(cand),
                None => return None,
            }
        }
    })
}

// ---------- command risk (mirror of JS commandRisk) ----------

fn has_word(text: &str, word: &str) -> bool {
    let b = text.as_bytes();
    let mut from = 0;
    while let Some(p) = find_ci(b, word, from) {
        if boundary_before(b, p) && boundary_after(b, p + word.len()) {
            return true;
        }
        from = p + 1;
    }
    false
}
fn has_phrase(text: &str, phrase: &str) -> bool {
    find_ci(text.as_bytes(), phrase, 0).is_some()
}

/// Returns (level, reasons) exactly as JS `commandRisk`.
pub fn command_risk(command: &str) -> (String, Vec<String>) {
    // Strip quote/backslash obfuscation between letters, collapse spaces.
    let chars: Vec<char> = command.trim().chars().collect();
    let mut cleaned = String::new();
    for (idx, c) in chars.iter().enumerate() {
        if matches!(c, '\'' | '"' | '\\') {
            let prev_alpha = idx > 0 && chars[idx - 1].is_ascii_alphabetic();
            let next_alpha = chars.get(idx + 1).map(|n| n.is_ascii_alphabetic()).unwrap_or(false);
            if prev_alpha || next_alpha {
                continue;
            }
        }
        cleaned.push(*c);
    }
    let text = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.is_empty() {
        return ("unknown".into(), vec!["Command is empty.".into()]);
    }
    let t = lower(&text);
    let words: Vec<&str> = t.split_whitespace().collect();
    let has = |w: &str| has_word(&t, w);
    let phrase = |p: &str| has_phrase(&t, p);
    // rm with combined r/f flags, in any order, as separate or joined flags.
    let rm_destructive = words.windows(2).any(|w| {
        w[0] == "rm"
            && w[1].starts_with('-')
            && !w[1].starts_with("--")
            && w[1].contains('r')
            && w[1].contains('f')
    }) || phrase("rm --recursive");
    let destructive = rm_destructive
        || has("mkfs") || has("wipefs") || has("shred")
        || phrase("dd if=") || phrase("dd of=")
        || phrase("> /dev/sd") || phrase(">/dev/sd")
        || phrase("> /dev/nvme") || phrase(">/dev/nvme")
        || phrase("> /dev/hd") || phrase(">/dev/hd")
        || (has("format") && words.iter().any(|w| w.len() == 2 && w.ends_with(':')))
        || phrase("del /s") || phrase("del /q")
        || (has("remove-item") && (phrase("-recurse") || phrase("-force")))
        || phrase("rd /s")
        || words.iter().enumerate().any(|(i, w)| {
            *w == "find"
                && words.get(i + 2).map(|_| {
                    words[i + 2..].iter().any(|x| x.contains("-delete"))
                }).unwrap_or(false)
        })
        || has("shutdown") || has("reboot")
        || phrase("docker system prune")
        || phrase("kubectl delete")
        || phrase("terraform destroy")
        || ((phrase("aws s3 rm") || phrase("aws s3 rb")) && phrase("--recursive"))
        || phrase("drop table") || phrase("drop database")
        || phrase("truncate table");
    let elevated = has("sudo")
        || phrase("chmod 777") || phrase("chmod -r 777")
        || phrase("chown -r")
        || phrase("reg delete")
        || (phrase("net user") && phrase("/add"))
        || phrase("sc delete")
        || phrase("taskkill /f")
        || phrase("kill -9 -1")
        || phrase("history -c");
    let download_exec = ["curl", "wget", "invoke-webrequest", "iwr", "certutil", "bitsadmin"]
        .iter()
        .any(|w| has(w))
        && (["| sh", "| bash", "| zsh", "| powershell", "| pwsh", "| python", "| node", "| perl", "| ruby",
             "| sudo sh", "| sudo bash", "-urlcache", "/transfer"]
            .iter()
            .any(|p| phrase(p)));
    let decode_exec = (phrase("base64 -d") || phrase("base64 --decode") || phrase("openssl enc -d"))
        && ["| sh", "| bash", "| zsh", "| powershell", "| pwsh"].iter().any(|p| phrase(p));
    let encoded_ps = words.iter().enumerate().any(|(i, w)| {
        (*w == "powershell" || *w == "pwsh")
            && words[i + 1..].iter().enumerate().any(|(j, x)| {
                (*x == "-enc" || *x == "-encodedcommand" || *x == "-e")
                    && i + 1 + j + 1 < words.len()
            })
    });
    let iex = has("invoke-expression") || has("iex");
    let fork_bomb = phrase(":()") && phrase("|") && phrase("&") && phrase("};");
    let git_risky = phrase("git push") || phrase("git reset --hard") || phrase("git clean -f");
    let install = words.windows(2).any(|w| {
        ["npm", "pnpm", "yarn", "pip", "gem", "cargo"].contains(&w[0])
            && (w[1] == "install" || w[1] == "add")
    });
    let publish = has("deploy") || has("publish") || has("release");
    let rm_any = words.windows(2).any(|w| {
        w[0] == "rm" && w[1].starts_with('-') && (w[1].contains('r') || w[1].contains('f'))
    });
    let changes = rm_any
        || has("unlink")
        || words.windows(3).any(|w| w[0] == "mv" && w[2] == "/dev/null")
        || words.windows(2).any(|w| {
            w[0] == "chmod"
                && ((w[1].len() >= 3 && w[1].len() <= 4 && w[1].chars().all(|c| ('0'..='7').contains(&c)))
                    || (w[1] == "-r"
                        && words.windows(3).any(|x| {
                            x[0] == "chmod"
                                && x[1] == "-r"
                                && x[2].len() >= 3
                                && x[2].len() <= 4
                                && x[2].chars().all(|c| ('0'..='7').contains(&c))
                        })))
        })
        || has("chown")
        || has("mount") || has("umount")
        || has("iptables") || has("ufw")
        || phrase("systemctl stop") || phrase("systemctl disable") || phrase("systemctl mask")
        || words.windows(3).any(|w| w[0] == "service" && w[2] == "stop");
    let secrets = has("env") || has("printenv")
        || words.iter().enumerate().any(|(i, w)| {
            *w == "cat"
                && words[i + 1..]
                    .iter()
                    .any(|x| x.contains(".env") || x.contains("id_rsa"))
        })
        || phrase("security find-generic-password")
        || has("keychain");
    let network = ["ssh", "scp", "rsync", "nc", "netcat", "socat"].iter().any(|w| has(w));

    let checks: [(bool, &str); 13] = [
        (destructive, "Destructive filesystem operation."),
        (elevated, "Elevated or broad permission change."),
        (download_exec, "Downloads and executes remote code."),
        (decode_exec, "Decodes and executes hidden code."),
        (encoded_ps, "Runs encoded PowerShell code."),
        (iex, "Executes code from a string."),
        (fork_bomb, "Fork bomb pattern."),
        (git_risky, "Can publish or discard repository work."),
        (install, "Installs third-party code."),
        (publish, "May publish or deploy software."),
        (changes, "Changes files, permissions, mounts, firewall, or services."),
        (secrets, "May expose secrets or environment values."),
        (network, "Opens a network or remote-access channel."),
    ];
    let reasons: Vec<String> = checks
        .iter()
        .filter(|(hit, _)| *hit)
        .map(|(_, reason)| reason.to_string())
        .collect();
    let level = if reasons.is_empty() {
        "normal"
    } else if reasons
        .iter()
        .any(|r| r.contains("Destructive") || r.contains("remote code"))
    {
        "critical"
    } else {
        "high"
    };
    (level.into(), reasons)
}

// ---------- WASM ABI ----------
// Strings cross as UTF-8 in linear memory. Inputs that need structure use
// \x1f between fields and \x1e between records (the JS loader falls back
// to the JS implementation if a field contains those separators).
// String results return a packed u64: (ptr << 32) | len; caller frees
// with af_dealloc.

#[no_mangle]
pub extern "C" fn af_alloc(len: usize) -> *mut u8 {
    let mut buf = Vec::with_capacity(len.max(1));
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}
#[no_mangle]
pub unsafe extern "C" fn af_dealloc(ptr: *mut u8, len: usize) {
    if !ptr.is_null() && len > 0 {
        drop(Vec::from_raw_parts(ptr, 0, len));
    }
}
unsafe fn read_str(ptr: *const u8, len: usize) -> String {
    if ptr.is_null() || len == 0 {
        return String::new();
    }
    String::from_utf8_lossy(std::slice::from_raw_parts(ptr, len)).into_owned()
}
fn pack(s: String) -> u64 {
    let bytes = s.into_bytes();
    let len = bytes.len();
    let ptr = af_alloc(len.max(1));
    unsafe {
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr, len);
    }
    ((ptr as u64) << 32) | (len as u64)
}
fn parse_raw_rules(encoded: &str) -> Vec<RawRule> {
    if encoded.is_empty() {
        return Vec::new();
    }
    encoded
        .split('\u{1e}')
        .map(|record| {
            let f: Vec<&str> = record.split('\u{1f}').collect();
            RawRule {
                action: f.first().copied().unwrap_or("").to_string(),
                resource: if f.get(1).copied() == Some("1") {
                    Some(f.get(2).copied().unwrap_or("").to_string())
                } else {
                    None
                },
                effect: f.get(3).copied().unwrap_or("").to_string(),
                exact: f.get(4).copied() == Some("1"),
                is_object: f.get(5).copied() != Some("0"),
            }
        })
        .collect()
}
fn encode_rules(rules: &[Rule]) -> String {
    rules
        .iter()
        .map(|r| {
            format!(
                "{}\u{1f}{}\u{1f}{}\u{1f}{}",
                r.action,
                r.resource,
                r.effect,
                if r.exact { "1" } else { "0" }
            )
        })
        .collect::<Vec<_>>()
        .join("\u{1e}")
}

#[no_mangle]
pub unsafe extern "C" fn af_glob_match(
    p_ptr: *const u8,
    p_len: usize,
    v_ptr: *const u8,
    v_len: usize,
) -> i32 {
    glob_match(&read_str(p_ptr, p_len), &read_str(v_ptr, v_len)) as i32
}
#[no_mangle]
pub unsafe extern "C" fn af_is_secret_resource(ptr: *const u8, len: usize) -> i32 {
    is_secret_resource(&read_str(ptr, len)) as i32
}
#[no_mangle]
pub unsafe extern "C" fn af_redact(ptr: *const u8, len: usize) -> u64 {
    pack(redact_code_secrets(&read_str(ptr, len)))
}
#[no_mangle]
pub unsafe extern "C" fn af_digest(ptr: *const u8, len: usize) -> u64 {
    pack(digest_text(&read_str(ptr, len)))
}
#[no_mangle]
pub unsafe extern "C" fn af_command_risk(ptr: *const u8, len: usize) -> u64 {
    let (level, reasons) = command_risk(&read_str(ptr, len));
    pack(format!("{level}\n{}", reasons.join("\n")))
}
/// Input: cap \x1e raw-rules. Output: encoded normalized rules.
#[no_mangle]
pub unsafe extern "C" fn af_normalize_rules(ptr: *const u8, len: usize) -> u64 {
    let input = read_str(ptr, len);
    let (cap_text, rest) = input.split_once('\u{1e}').unwrap_or(("500", ""));
    let cap: i64 = cap_text.parse().unwrap_or(500);
    pack(encode_rules(&normalize_rules(&parse_raw_rules(rest), cap)))
}
/// Input: action \x1f resource \x1f fallback \x1e raw-rules.
/// Output: effect \x1f secret(0/1) \x1f matched-index(-1 if none).
#[no_mangle]
pub unsafe extern "C" fn af_evaluate(ptr: *const u8, len: usize) -> u64 {
    let input = read_str(ptr, len);
    let (head, rest) = input.split_once('\u{1e}').unwrap_or((&input, ""));
    let f: Vec<&str> = head.split('\u{1f}').collect();
    let (effect, secret, idx) = evaluate_permission(
        &parse_raw_rules(rest),
        f.first().copied().unwrap_or(""),
        f.get(1).copied().unwrap_or("*"),
        f.get(2).copied().unwrap_or("ask"),
    );
    pack(format!(
        "{effect}\u{1f}{}\u{1f}{}",
        if secret { 1 } else { 0 },
        idx.map(|i| i as i64).unwrap_or(-1)
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn glob_basics() {
        assert!(glob_match("*", "anything/at/all"));
        assert!(glob_match("/proj/**", "/proj/a/b.js"));
        assert!(glob_match("/proj/**", "/proj"));
        assert!(!glob_match("/proj/*", "/proj/a/b.js"));
        assert!(glob_match("*.JS", "app.js"));
        assert!(!glob_match("", "x"));
        assert!(glob_match("a/**/c", "a/c"));
        assert!(glob_match("a/**/c", "a/b/c"));
    }
    #[test]
    fn secret_resources() {
        assert!(is_secret_resource("/proj/.env"));
        assert!(is_secret_resource("/proj/.env.local"));
        assert!(is_secret_resource("~/.ssh/id_rsa"));
        assert!(is_secret_resource("/x/credentials.json"));
        assert!(!is_secret_resource("/proj/src/app.js"));
        assert!(!is_secret_resource("/proj/secretary-notes.md"));
    }
    #[test]
    fn deny_survives_cap() {
        let mut raw: Vec<RawRule> = (0..600)
            .map(|i| RawRule {
                action: "read".into(),
                resource: Some(format!("/p/{i}")),
                effect: "allow".into(),
                exact: false,
                is_object: true,
            })
            .collect();
        raw.push(RawRule {
            action: "shell".into(),
            resource: Some("*".into()),
            effect: "deny".into(),
            exact: false,
            is_object: true,
        });
        let out = normalize_rules(&raw, 500);
        assert!(out.iter().any(|r| r.effect == "deny"));
        assert!(out.len() <= 500);
    }
    #[test]
    fn redact_basics() {
        assert_eq!(
            redact_code_secrets("Authorization: Bearer abcdefgh12345678"),
            "Authorization: Bearer [redacted-secret]"
        );
        assert!(!redact_code_secrets("key = \"sk-abcdefgh12345678\"").contains("sk-abc"));
        assert_eq!(redact_code_secrets("hello world"), "hello world");
    }
    #[test]
    fn risk_basics() {
        assert_eq!(command_risk("ls -la").0, "normal");
        assert_eq!(command_risk("rm -rf /tmp/x").0, "critical");
        assert_eq!(command_risk("").0, "unknown");
    }
}
