//! `<id>.automaticDestinations-ms`: the files Windows noted for an app and the ones pinned to its list. A compound file
//! whose `DestList` stream lists the entries; each entry's shell link is a stream named by its number. Undocumented.

use std::io::{Cursor, Read};

use super::u32_at;

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Entry {
    pub number: u32,
    /// Its place among the pinned ones.
    pub pin: Option<u32>,
    pub last_used: u64,
    pub uses: u32,
}

pub(super) struct AutomaticList<'a> {
    pub entries: Vec<Entry>,
    file: cfb::CompoundFile<Cursor<&'a [u8]>>,
}

const HEADER_SIZE: usize = 32;
const MAX_LINK_SIZE: u64 = 1024 * 1024;

impl<'a> AutomaticList<'a> {
    pub fn parse(bytes: &'a [u8]) -> Option<Self> {
        let mut file = cfb::CompoundFile::open(Cursor::new(bytes)).ok()?;
        let mut list = Vec::new();
        file.open_stream("/DestList").ok()?.read_to_end(&mut list).ok()?;
        Some(Self { entries: parse_entries(&list)?, file })
    }

    pub fn link(&mut self, entry: &Entry) -> Option<Vec<u8>> {
        let mut link = Vec::new();
        self.file.open_stream(format!("/{:x}", entry.number)).ok()?.take(MAX_LINK_SIZE).read_to_end(&mut link).ok()?;
        Some(link)
    }

    pub fn pinned(&self) -> Vec<Entry> {
        self.sorted(|e| e.pin.is_some(), |e| u64::from(e.pin.unwrap_or_default()))
    }

    pub fn recent(&self) -> Vec<Entry> {
        self.sorted(|e| e.pin.is_none(), |e| u64::MAX - e.last_used)
    }

    pub fn frequent(&self) -> Vec<Entry> {
        self.sorted(|e| e.pin.is_none(), |e| u64::MAX - u64::from(e.uses))
    }

    fn sorted(&self, keep: impl Fn(&Entry) -> bool, key: impl Fn(&Entry) -> u64) -> Vec<Entry> {
        let mut entries: Vec<Entry> = self.entries.iter().filter(|e| keep(e)).cloned().collect();
        entries.sort_by_key(key);
        entries
    }
}

/// Windows 7 wrote version 1; Windows 10 and 11 write 3 and up, with more fields before the path and a block after it.
fn parse_entries(b: &[u8]) -> Option<Vec<Entry>> {
    if b.is_empty() {
        return Some(Vec::new());
    }
    let (version, count) = (u32_at(b, 0)?, u32_at(b, 4)?);
    if !(1..=16).contains(&version) {
        return None;
    }
    let mut entries = Vec::new();
    let mut at = HEADER_SIZE;
    for _ in 0..count {
        let Some((entry, next)) = parse_entry(b, at, version) else { break };
        entries.push(entry);
        at = next;
    }
    Some(entries)
}

fn parse_entry(b: &[u8], at: usize, version: u32) -> Option<(Entry, usize)> {
    let path_length = |at: usize| Some(u16::from_le_bytes(b.get(at..at + 2)?.try_into().ok()?) as usize * 2);
    let pin = u32_at(b, at + 108)?;
    let entry = Entry {
        number: u32_at(b, at + 88)?,
        pin: (pin <= i32::MAX as u32).then_some(pin),
        last_used: u64::from_le_bytes(b.get(at + 100..at + 108)?.try_into().ok()?),
        uses: if version == 1 { 0 } else { u32_at(b, at + 116)? },
    };
    let path_end = if version == 1 { at + 114 + path_length(at + 112)? } else { at + 130 + path_length(at + 128)? };
    b.get(..path_end)?;
    let next = if version == 1 { path_end } else { path_end + 4 + u32_at(b, path_end).unwrap_or(0) as usize };
    Some((entry, next))
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use std::io::Write;

    fn entry(number: u32, pin: Option<u32>, last_used: u64, uses: u32) -> Entry {
        Entry { number, pin, last_used, uses }
    }

    fn sample() -> Vec<Entry> {
        vec![
            entry(5, None, 1_000, 9),
            entry(2, Some(1), 500, 1),
            entry(0x1a, None, 3_000, 2),
            entry(1, Some(0), 200, 1),
        ]
    }

    /// `extra` is the size of the block after each path.
    pub fn build(version: u32, entries: &[Entry], extra: usize) -> Vec<u8> {
        let mut out = vec![0u8; HEADER_SIZE];
        out[..4].copy_from_slice(&version.to_le_bytes());
        out[4..8].copy_from_slice(&(entries.len() as u32).to_le_bytes());
        for e in entries {
            let path: Vec<u8> = format!(r"C:\ş\{}.txt", e.number).encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
            let mut v = vec![0xEEu8; if version == 1 { 114 } else { 130 }];
            v[88..92].copy_from_slice(&e.number.to_le_bytes());
            v[100..108].copy_from_slice(&e.last_used.to_le_bytes());
            v[108..112].copy_from_slice(&e.pin.map_or(-1, |p| p as i32).to_le_bytes());
            let len = v.len();
            v[len - 2..].copy_from_slice(&((path.len() / 2) as u16).to_le_bytes());
            if version != 1 {
                v[116..120].copy_from_slice(&e.uses.to_le_bytes());
            }
            v.extend(path);
            if version != 1 {
                v.extend((extra as u32).to_le_bytes());
                v.extend(vec![0x31; extra]);
            }
            out.extend(v);
        }
        out
    }

    #[test]
    fn reads_both_versions_and_steps_over_the_block_after_a_path() {
        assert_eq!(parse_entries(&build(6, &sample(), 0)).unwrap(), sample());
        assert_eq!(parse_entries(&build(6, &sample(), 2988)).unwrap(), sample());
        let old = parse_entries(&build(1, &sample(), 0)).unwrap();
        assert_eq!(old.iter().map(|e| (e.number, e.pin)).collect::<Vec<_>>(), sample().iter().map(|e| (e.number, e.pin)).collect::<Vec<_>>());
    }

    #[test]
    fn damaged_lists_never_panic() {
        let good = build(6, &sample(), 7);
        for n in 1..good.len() {
            let _ = parse_entries(&good[..n]);
        }
        assert_eq!(parse_entries(&[]), Some(vec![]));
        assert_eq!(parse_entries(&[0xFF; 200]), None);
    }

    #[test]
    fn orders_pins_recent_and_frequent_and_finds_an_entry_s_link() {
        let mut file = cfb::CompoundFile::create(Cursor::new(Vec::new())).unwrap();
        file.create_stream("/DestList").unwrap().write_all(&build(6, &sample(), 0)).unwrap();
        file.create_stream("/1a").unwrap().write_all(b"a link").unwrap();
        file.flush().unwrap();
        let bytes = file.into_inner().into_inner();
        let mut list = AutomaticList::parse(&bytes).unwrap();
        let numbers = |entries: Vec<Entry>| entries.iter().map(|e| e.number).collect::<Vec<_>>();
        assert_eq!(numbers(list.pinned()), [1, 2]);
        assert_eq!(numbers(list.recent()), [0x1a, 5]);
        assert_eq!(numbers(list.frequent()), [5, 0x1a]);
        let newest = list.recent()[0].clone();
        assert_eq!(list.link(&newest).as_deref(), Some(b"a link".as_slice()));
        assert!(list.link(&entry(77, None, 0, 0)).is_none());
        assert!(AutomaticList::parse(b"not a compound file").is_none());
    }
}
