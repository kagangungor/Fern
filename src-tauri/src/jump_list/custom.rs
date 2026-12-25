//! `<id>.customDestinations-ms`: the tasks and categories an app wrote itself. Undocumented:
//!
//! ```text
//! u32 version (2) | u32 categories | u32 0
//! category: u32 type, then
//!   0, the app's own: u16 name length | UTF-16 name | u32 entries | entries
//!   1, one of Windows': u32 which (1 frequent, 2 recent)
//!   2, the tasks:     u32 entries | entries
//!   u32 0xBABFFBAB
//! entry: the shell link's CLSID, then the link as in a .lnk file
//! ```

use super::{u32_at, utf16};

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum Kind {
    Named(String),
    Recent,
    Frequent,
    Unknown,
    Tasks,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Category {
    pub kind: Kind,
    pub links: Vec<Vec<u8>>,
}

#[derive(Debug, Default)]
pub(super) struct CustomList {
    pub categories: Vec<Category>,
    /// False when the file is damaged or was being written; the categories before that point are kept.
    pub complete: bool,
}

const MAX_CATEGORIES: u32 = 256;
const FOOTER: [u8; 4] = [0xAB, 0xFB, 0xBF, 0xBA];
const LINK_HEADER_SIZE: usize = 0x4C;
pub(super) const LINK_CLSID: [u8; 16] = [0x01, 0x14, 0x02, 0, 0, 0, 0, 0, 0xC0, 0, 0, 0, 0, 0, 0, 0x46];

fn entry_starts_at(b: &[u8], at: usize) -> bool {
    b.get(at..at + 36).is_some_and(|w| w[..16] == LINK_CLSID && w[16..20] == [0x4C, 0, 0, 0] && w[20..] == LINK_CLSID)
}

/// A link doesn't say how long it is, so it runs to the next entry, the last one to the footer. A title can hold the
/// footer's bytes too; the real one is followed by a category type or the end of the file.
fn link_end(b: &[u8], from: usize, last: bool) -> Option<usize> {
    (from..b.len().saturating_sub(3)).find(|&i| {
        entry_starts_at(b, i)
            || (last && b[i..i + 4] == FOOTER && (i + 4 == b.len() || u32_at(b, i + 4).is_some_and(|t| t <= 2)))
    })
}

pub(super) fn parse(b: &[u8]) -> CustomList {
    let mut list = CustomList::default();
    let (Some(2), Some(count)) = (u32_at(b, 0), u32_at(b, 4)) else { return list };
    let mut at = 12;
    for _ in 0..count.min(MAX_CATEGORIES) {
        let Some((category, next)) = category(b, at) else { return list };
        list.categories.push(category);
        at = next;
    }
    list.complete = count <= MAX_CATEGORIES;
    list
}

fn category(b: &[u8], start: usize) -> Option<(Category, usize)> {
    let mut at = start + 8;
    let (kind, entries) = match (u32_at(b, start)?, u32_at(b, start + 4)) {
        (0, _) => {
            let chars = u16::from_le_bytes(b.get(start + 4..start + 6)?.try_into().ok()?) as usize;
            let name_end = start + 6 + chars * 2;
            at = name_end + 4;
            (Kind::Named(utf16(b.get(start + 6..name_end)?)), u32_at(b, name_end)?)
        }
        (1, Some(1)) => (Kind::Frequent, 0),
        (1, Some(2)) => (Kind::Recent, 0),
        (1, Some(_)) => (Kind::Unknown, 0),
        (2, Some(entries)) => (Kind::Tasks, entries),
        _ => return None,
    };
    let mut links = Vec::new();
    for i in 0..entries {
        if b.get(at..at + 16)? != LINK_CLSID {
            return None;
        }
        let link = at + 16;
        at = link_end(b, link + LINK_HEADER_SIZE, i + 1 == entries)?;
        links.push(b[link..at].to_vec());
    }
    (b.get(at..at + 4)? == FOOTER).then_some((Category { kind, links }, at + 4))
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;

    fn link(body: &[u8]) -> Vec<u8> {
        let mut v = vec![0x4C, 0, 0, 0];
        v.extend(LINK_CLSID);
        v.resize(LINK_HEADER_SIZE, 0);
        v.extend(body);
        v
    }

    pub fn build(categories: &[Category]) -> Vec<u8> {
        let mut out = Vec::new();
        let num = |out: &mut Vec<u8>, n: u32| out.extend(n.to_le_bytes());
        for n in [2, categories.len() as u32, 0] {
            num(&mut out, n);
        }
        for c in categories {
            match &c.kind {
                Kind::Named(name) => {
                    num(&mut out, 0);
                    let units: Vec<u16> = name.encode_utf16().collect();
                    out.extend((units.len() as u16).to_le_bytes());
                    out.extend(units.iter().flat_map(|u| u.to_le_bytes()));
                    num(&mut out, c.links.len() as u32);
                }
                Kind::Tasks => {
                    num(&mut out, 2);
                    num(&mut out, c.links.len() as u32);
                }
                known => {
                    num(&mut out, 1);
                    num(&mut out, match known { Kind::Frequent => 1, Kind::Recent => 2, _ => 9 });
                }
            }
            for l in &c.links {
                out.extend(LINK_CLSID);
                out.extend(l);
            }
            out.extend(FOOTER);
        }
        out
    }

    fn sample() -> Vec<Category> {
        let mut tricky = b"title ".to_vec();
        tricky.extend(FOOTER);
        tricky.extend(b" and more");
        vec![
            Category { kind: Kind::Recent, links: vec![] },
            Category { kind: Kind::Named("Sık ziyaret edilenler".into()), links: vec![link(&tricky), link(b"two")] },
            Category { kind: Kind::Frequent, links: vec![] },
            Category { kind: Kind::Unknown, links: vec![] },
            Category { kind: Kind::Tasks, links: vec![link(b"new window"), link(b""), link(&tricky)] },
        ]
    }

    #[test]
    fn reads_every_kind_of_category() {
        let list = parse(&build(&sample()));
        assert!(list.complete);
        assert_eq!(list.categories, sample());
    }

    #[test]
    fn a_damaged_file_keeps_what_came_before_and_never_panics() {
        let mut categories = sample();
        // Cut right after footer bytes inside the last link, a file can't be told from a whole one
        categories[4].links.pop();
        let good = build(&categories);
        for n in 0..good.len() {
            assert!(!parse(&good[..n]).complete, "cut at {n}");
        }
        let mut bad = good;
        bad[24..28].copy_from_slice(&9u32.to_le_bytes());
        let list = parse(&bad);
        assert!(!list.complete);
        assert_eq!(list.categories.len(), 1);
        assert!(parse(&[0; 24]).categories.is_empty());
    }
}
