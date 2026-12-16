// FontForge fc-list parsing benchmark helper by A.R.J.
// Reads the same TSV format FontForge requests from fc-list on stdin and
// prints row count, distinct family count, and a checksum as JSON.
// Applies the identical 20,000-row safety cap as core.js.
use std::collections::HashSet;
use std::io::{self, Read};

fn clean(s: &str, max: usize) -> String {
    let mut out = String::new();
    for ch in s.chars() {
        let c = if (ch as u32) < 0x20 || ch as u32 == 0x7f
            || matches!(ch, '"' | '\\' | '<' | '>' | '`') { ' ' } else { ch };
        out.push(c);
    }
    let collapsed = out.split_whitespace().collect::<Vec<_>>().join(" ");
    collapsed.chars().take(max).collect::<String>().trim().to_string()
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).expect("read stdin");
    let mut rows: usize = 0;
    let mut families: HashSet<String> = HashSet::new();
    let mut checksum: usize = 0;
    let mut seen: HashSet<String> = HashSet::new();
    for line in input.lines() {
        if rows >= 20000 { break; }
        if line.trim().is_empty() { continue; }
        let parts: Vec<&str> = line.split('\t').collect();
        if parts.len() < 4 { continue; }
        let file = parts[0].trim();
        if !file.starts_with('/') || file.chars().any(|c| (c as u32) < 0x20 || c as u32 == 0x7f) {
            continue;
        }
        let family = match parts[1].split(',').map(|s| clean(s, 120)).find(|s| !s.is_empty()) {
            Some(f) => f,
            None => continue,
        };
        let style = parts[2].split(',').map(|s| clean(s, 80))
            .find(|s| !s.is_empty()).unwrap_or_else(|| "Regular".to_string());
        let id = format!("{}|{}|{}", file, family, style);
        if !seen.insert(id) { continue; }
        rows += 1;
        families.insert(family.to_lowercase());
        checksum += family.chars().count() + style.chars().count() + file.chars().count();
    }
    println!("{{\"rows\":{},\"families\":{},\"checksum\":{}}}", rows, families.len(), checksum);
}
