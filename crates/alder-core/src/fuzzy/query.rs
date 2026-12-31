//! Query tokenization for fuzzy path matching (space-separated tokens,
//! `dir/file` slash splits, and `/prefix` root anchoring).

pub(super) struct ParsedToken {
    pub(super) chars: Vec<char>,
    pub(super) ascii: Option<Vec<u8>>,
    /// If the token contains `/`, split into `(dir_part, file_part)` at the last `/`.
    pub(super) split: Option<(Box<ParsedToken>, Box<ParsedToken>)>,
    pub(super) root_anchored: bool,
}

fn make_token(raw: &str, root_anchored: bool, allow_split: bool) -> Option<ParsedToken> {
    let chars: Vec<char> = raw.chars().flat_map(char::to_lowercase).collect();
    if chars.is_empty() {
        return None;
    }
    let ascii = chars
        .iter()
        .all(|c| c.is_ascii())
        .then(|| chars.iter().map(|&c| c as u8).collect());
    let split = if allow_split {
        raw.rsplit_once('/').and_then(|(dir_part, file_part)| {
            let dp = dir_part.trim_matches('/');
            let fp = file_part.trim_matches('/');
            if dp.is_empty() || fp.is_empty() {
                return None;
            }
            let d_tok = make_token(dp, root_anchored, false)?;
            let f_tok = make_token(fp, false, false)?;
            Some((Box::new(d_tok), Box::new(f_tok)))
        })
    } else {
        None
    };
    Some(ParsedToken {
        chars,
        ascii,
        split,
        root_anchored,
    })
}

pub(super) fn parse_tokens(body: &str, root_anchored: bool) -> Vec<ParsedToken> {
    let mut out = Vec::new();
    for (idx, part) in body.split_whitespace().enumerate() {
        let anchored = root_anchored && idx == 0;
        if let Some(tok) = make_token(part, anchored, true) {
            out.push(tok);
        }
    }
    out
}
