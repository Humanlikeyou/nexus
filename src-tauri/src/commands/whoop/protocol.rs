//! WHOOP 4.0 BLE protocol for Amara's own strap sync: framing, command frames and decoders.
//!
//! Ported from NOOP (`Packages/WhoopProtocol`, `Strand/BLE/Commands.swift`, `docs/PROTOCOL_WHOOP4.md`,
//! `PROTOCOL_TRANSPORT.md`, `PROTOCOL_SENSORS.md`), Copyright 2026 NoopApp, PolyForm Noncommercial 1.0.0
//! (personal, noncommercial use; notice kept in `third-party/noop`). NOOP's WHOOP 4.0 layer adapts
//! `johnmiddleton12/my-whoop`. Only WHOOP 4.0 (Taisun's strap: `pairedDevice.model = "WHOOP 4.0"`) is
//! implemented; WHOOP 5/MG frames are rejected, never guessed.
//!
//! Pure functions only: no Bluetooth, no I/O. The driver lives in `whoop::sync`.

use uuid::Uuid;

pub const SERVICE: Uuid = Uuid::from_u128(0x61080001_8d6d_82b8_614a_1c8cb0f8dcc6);
pub const CMD_WRITE: Uuid = Uuid::from_u128(0x61080002_8d6d_82b8_614a_1c8cb0f8dcc6);
pub const CMD_NOTIFY: Uuid = Uuid::from_u128(0x61080003_8d6d_82b8_614a_1c8cb0f8dcc6);
pub const EVENT_NOTIFY: Uuid = Uuid::from_u128(0x61080004_8d6d_82b8_614a_1c8cb0f8dcc6);
pub const DATA_NOTIFY: Uuid = Uuid::from_u128(0x61080005_8d6d_82b8_614a_1c8cb0f8dcc6);

/// Largest frame the reassembler will wait for (the legacy IMU frame is 1,928 bytes).
pub const MAX_FRAME: usize = 4096;
const SOF: u8 = 0xAA;
const MIN_FRAME: usize = 11;

#[allow(dead_code)]
pub mod packet {
    pub const COMMAND: u8 = 35;
    pub const COMMAND_RESPONSE: u8 = 36;
    pub const REALTIME: u8 = 40;
    pub const REALTIME_RAW: u8 = 43;
    pub const HISTORICAL: u8 = 47;
    pub const EVENT: u8 = 48;
    pub const METADATA: u8 = 49;
    pub const CONSOLE_LOGS: u8 = 50;
}

/// The command subset Amara sends (WHOOP 4.0 numbering). Destructive commands (reboot 29, power cycle 32,
/// firmware/config writes) are deliberately absent.
#[allow(dead_code)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum Cmd {
    ToggleRealtimeHr = 3,
    ReportVersionInfo = 7,
    SetClock = 10,
    GetClock = 11,
    AbortHistorical = 20,
    SendHistoricalData = 22,
    HistoricalDataResult = 23,
    GetBatteryLevel = 26,
    GetDataRange = 34,
    GetHelloHarvard = 35,
    SendR10R11Realtime = 63,
    SetAlarmTime = 66,
    GetAlarmTime = 67,
    /// Fires the strap's alarm buzz now; NOOP sends it after RUN_HAPTICS_PATTERN for the one-shot buzz (#921).
    RunAlarm = 68,
    DisableAlarm = 69,
    GetAdvertisingNameHarvard = 76,
    /// Renames the strap (WHOOP 4.0); the strap reboots to apply. Sent only after the native approval dialog.
    SetAdvertisingNameHarvard = 77,
    RunHapticsPattern = 79,
    StartRawData = 81,
    StopRawData = 82,
    /// Read-only; NOOP keeps it a diagnostic probe (#690): the reply is shown raw, never interpreted.
    GetBodyLocationAndStatus = 84,
    ToggleImuMode = 106,
    /// Read-only feature-flag NAME walk (NOOP #761): 117 for the count, then 118 repeatedly (a cursor).
    StartFeatureFlagKeyExchange = 117,
    SendNextFeatureFlag = 118,
    StopHaptics = 122,
}

/// Longest advertising name in bytes (NOOP `maxAdvertisingNameBytes`: room left in the 31-byte BLE advert).
pub const MAX_NAME_BYTES: usize = 24;

/// SET_ADVERTISING_NAME_HARVARD (77) payload, NOOP's `advertisingNamePayload`: `[0, 0] + UTF-8 name + [0]`,
/// the name trimmed and clamped to 24 bytes on a character boundary. `None` when nothing is left.
pub fn advertising_name_payload(name: &str) -> Option<Vec<u8>> {
    let mut n = name.trim().to_string();
    while n.len() > MAX_NAME_BYTES {
        n.pop();
    }
    if n.is_empty() || n.chars().any(|c| c.is_control()) {
        return None;
    }
    let mut p = vec![0, 0];
    p.extend_from_slice(n.as_bytes());
    p.push(0);
    Some(p)
}

/// The name in a GET_ADVERTISING_NAME_HARVARD (76) response payload: its printable ASCII, trimmed (NOOP
/// `FrameRouter.advertisingName`). `None` when nothing printable is left.
pub fn advertising_name(body: &[u8]) -> Option<String> {
    let s: String = body.iter().filter(|b| (32..127).contains(*b)).map(|&b| b as char).collect();
    let s = s.trim().to_string();
    (!s.is_empty()).then_some(s)
}

/// What a SET_ADVERTISING_NAME (77) result byte means (NOOP `FrameRouter.renameAck`).
pub fn rename_ack(result: Option<u8>) -> &'static str {
    match result {
        Some(1) => "Renamed. Your strap restarts to apply the new name.",
        Some(0) => "The strap turned the rename down.",
        Some(2) => "Rename pending.",
        Some(3) => "This strap's firmware doesn't support renaming.",
        _ => "Rename sent. The new name shows after the strap reconnects.",
    }
}

/// The strap firmware (`fw_harvard`, a.b.c.d) in a REPORT_VERSION_INFO (7) response payload. NOOP's
/// PostHooks read `<BBBLLLLLLLL` from `[origin_seq, result, …]`; Amara's `body` starts after those two
/// bytes, so the four u32 sit at 1, 5, 9 and 13. Needs at least 29 payload bytes (NOOP's 31 minus 2).
pub fn firmware_version(body: &[u8]) -> Option<String> {
    if body.len() < 29 {
        return None;
    }
    let mut b = body.to_vec();
    b.resize(33, 0);
    let v: Vec<u32> = [1usize, 5, 9, 13].iter().map(|&o| u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]])).collect();
    Some(format!("{}.{}.{}.{}", v[0], v[1], v[2], v[3]))
}

/// The strap's own clock (unix seconds) in a GET_CLOCK (11) response payload: NOOP's PostHooks read a u32 at
/// `pay[2]`, which is offset 0 of Amara's `body`.
pub fn strap_clock(body: &[u8]) -> Option<i64> {
    (body.len() >= 4).then(|| u32::from_le_bytes([body[0], body[1], body[2], body[3]]) as i64)
}

/// One SEND_NEXT_FF (118) record (NOOP `FeatureFlagProbe`): `[revision][index][validKey][key ASCII, NUL]`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FlagRecord {
    Key { index: u8, name: String },
    EmptySlot { index: u8 },
    End,
}

/// Hard ceiling on 118 round-trips in one walk (NOOP `maxFlags`), whatever count the strap reports.
pub const MAX_FLAGS: usize = 128;

/// The flag count in a START_FF_KEY_EXCHANGE (117) record: `[revision][count u16 LE]`.
pub fn flag_count(body: &[u8]) -> Option<u16> {
    (body.len() >= 3).then(|| u16::from_le_bytes([body[1], body[2]]))
}

/// A SEND_NEXT_FF (118) record. Fails closed (`None`) on a short record or a name that isn't printable.
pub fn flag_record(body: &[u8]) -> Option<FlagRecord> {
    if body.len() < 2 {
        return None;
    }
    let index = body[1];
    if index == 0xFF {
        return Some(FlagRecord::End);
    }
    if body.len() < 3 {
        return None;
    }
    if body[2] == 0 {
        return Some(FlagRecord::EmptySlot { index });
    }
    let raw: Vec<u8> = body[3..].iter().copied().take_while(|&b| b != 0).collect();
    if raw.is_empty() || raw.len() > 32 || !raw.iter().all(|b| (33..127).contains(b)) {
        return None;
    }
    Some(FlagRecord::Key { index, name: String::from_utf8(raw).ok()? })
}

static CRC8_TABLE: [u8; 256] = {
    let mut t = [0u8; 256];
    let mut i = 0;
    while i < 256 {
        let mut c = i as u8;
        let mut b = 0;
        while b < 8 {
            c = if c & 0x80 != 0 { (c << 1) ^ 0x07 } else { c << 1 };
            b += 1;
        }
        t[i] = c;
        i += 1;
    }
    t
};

/// CRC-8, polynomial 0x07, init 0 (over the two length bytes of a WHOOP 4 frame).
pub fn crc8(bytes: &[u8]) -> u8 {
    bytes.iter().fold(0u8, |c, b| CRC8_TABLE[(c ^ b) as usize])
}

/// zlib CRC-32 (reflected, 0xEDB88320).
pub fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &b in bytes {
        crc ^= b as u32;
        for _ in 0..8 {
            crc = if crc & 1 != 0 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
        }
    }
    crc ^ 0xFFFF_FFFF
}

/// A complete framed COMMAND packet for characteristic `…0002`.
pub fn command_frame(seq: u8, cmd: Cmd, payload: &[u8]) -> Vec<u8> {
    let mut inner = vec![packet::COMMAND, seq, cmd as u8];
    inner.extend_from_slice(payload);
    let len = (inner.len() + 4) as u16;
    let lb = len.to_le_bytes();
    let mut out = vec![SOF, lb[0], lb[1], crc8(&lb)];
    out.extend_from_slice(&inner);
    out.extend_from_slice(&crc32(&inner).to_le_bytes());
    out
}

/// SET_CLOCK payloads: NOOP sends both (8-byte for newer firmware, legacy 9-byte for 41.17.x); each is a
/// no-op on the other firmware and both carry the same seconds (NOOP #120).
pub fn set_clock_payloads(now: u32) -> [Vec<u8>; 2] {
    let s = now.to_le_bytes();
    let mut a = s.to_vec();
    a.extend_from_slice(&[0; 4]);
    let mut b = s.to_vec();
    b.extend_from_slice(&[0; 5]);
    [a, b]
}

/// SET_ALARM_TIME (66) Rev1 9-byte form, pinned in NOOP against an official-app capture (#535).
pub fn alarm_payload(epoch: u32) -> Vec<u8> {
    let s = epoch.to_le_bytes();
    vec![0x01, s[0], s[1], s[2], s[3], 0, 0, 0, 0]
}

/// RUN_HAPTICS_PATTERN (79) body as NOOP sends it on a WHOOP 4.0: preset pattern 2 (the graduated alarm buzz,
/// hardware-confirmed) with `loops` loops. NOOP: one-shot buzz 3 loops, breath inhale 1 / exhale 2, Lucid cue 1.
pub const BUZZ_PATTERN: u8 = 2;
pub fn haptic_payload(loops: u8) -> Vec<u8> {
    vec![BUZZ_PATTERN, loops.clamp(1, 5), 0, 0, 0]
}

/// HISTORICAL_DATA_RESULT (23) ack for a HISTORY_END: `01 || ack_block[8]`, sent only after a durable commit.
pub fn history_ack_payload(ack: &[u8; 8]) -> Vec<u8> {
    let mut p = vec![0x01];
    p.extend_from_slice(ack);
    p
}

/// Full WHOOP 4 verdict: SOF, minimum, exact length, CRC8 over the length bytes, CRC32 over the inner.
pub fn frame_ok(f: &[u8]) -> bool {
    if f.len() < MIN_FRAME || f[0] != SOF {
        return false;
    }
    let len = u16::from_le_bytes([f[1], f[2]]) as usize;
    if len < 7 || len + 4 != f.len() || crc8(&f[1..3]) != f[3] {
        return false;
    }
    crc32(&f[4..len]) == u32::from_le_bytes([f[len], f[len + 1], f[len + 2], f[len + 3]])
}

/// Reassembles notification fragments into CRC-valid frames. Garbage before a start byte and frames that
/// fail either CRC are skipped one byte at a time (resync), never decoded.
#[derive(Default)]
pub struct Reassembler {
    buf: Vec<u8>,
    pub rejected: u64,
}

impl Reassembler {
    pub fn push(&mut self, chunk: &[u8]) -> Vec<Vec<u8>> {
        self.buf.extend_from_slice(chunk);
        let mut out = Vec::new();
        loop {
            match self.buf.iter().position(|&b| b == SOF) {
                None => {
                    self.buf.clear();
                    break;
                }
                Some(i) if i > 0 => {
                    self.buf.drain(..i);
                }
                _ => {}
            }
            if self.buf.len() < 4 {
                break;
            }
            let total = u16::from_le_bytes([self.buf[1], self.buf[2]]) as usize + 4;
            if total < MIN_FRAME || total > MAX_FRAME || crc8(&self.buf[1..3]) != self.buf[3] {
                self.rejected += 1;
                self.buf.drain(..1);
                continue;
            }
            if self.buf.len() < total {
                break;
            }
            let f: Vec<u8> = self.buf[..total].to_vec();
            if frame_ok(&f) {
                self.buf.drain(..total);
                out.push(f);
            } else {
                self.rejected += 1;
                self.buf.drain(..1);
            }
        }
        out
    }
}

/// One decoded history second (type 47, layout v12/v24). Raw optical/thermal words are kept raw, exactly
/// as NOOP stores them (`skinTempSample.raw`, `respSample.raw`, `spo2Sample.red/ir`).
#[derive(Debug, Clone, PartialEq)]
pub struct HistSecond {
    pub ts: i64,
    pub bpm: Option<i64>,
    pub rr_ms: Vec<i64>,
    pub gravity: Option<(f64, f64, f64)>,
    pub skin_contact: Option<u8>,
    pub spo2: Option<(i64, i64)>,
    pub skin_temp_raw: Option<i64>,
    pub resp_raw: Option<i64>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Packet {
    Response { cmd: u8, origin_seq: u8, result: u8, body: Vec<u8> },
    Realtime { ts: i64, bpm: i64, rr_ms: Vec<i64> },
    History(HistSecond),
    /// A type-47 layout Amara doesn't map (v5/7/9/25/unknown). The frame is still kept raw.
    HistoryUnmapped { version: u8, ts: Option<i64> },
    HistoryStart,
    HistoryEnd { unix: i64, ack: [u8; 8] },
    HistoryComplete,
    Battery { soc: f64, mv: Option<i64>, charging: Option<bool> },
    /// `ts`: the strap's own event time (u32 at offset 8), when present.
    Event { kind: u8, ts: Option<i64> },
    Other { ptype: u8 },
}

fn u16le(f: &[u8], o: usize) -> Option<u16> {
    f.get(o..o + 2).map(|b| u16::from_le_bytes([b[0], b[1]]))
}
fn u32le(f: &[u8], o: usize) -> Option<u32> {
    f.get(o..o + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}
fn f32le(f: &[u8], o: usize) -> Option<f64> {
    f.get(o..o + 4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f64)
}

/// Decode one CRC-valid frame (`frame_ok` must already hold). Reads never cross the declared length.
pub fn decode(f: &[u8]) -> Packet {
    let len = u16::from_le_bytes([f[1], f[2]]) as usize;
    let body = &f[..len]; // everything before the CRC32 trailer
    let ptype = body[4];
    match ptype {
        packet::COMMAND_RESPONSE if body.len() >= 9 => {
            let cmd = body[6];
            let result = body[8];
            let rest = body[9..].to_vec();
            if cmd == Cmd::GetBatteryLevel as u8 && result == 1 {
                if let Some(t) = u16le(body, 9) {
                    return Packet::Battery { soc: t as f64 / 10.0, mv: None, charging: None };
                }
            }
            Packet::Response { cmd, origin_seq: body[7], result, body: rest }
        }
        packet::REALTIME if body.len() >= 14 => {
            let ts = u32le(body, 6).unwrap_or(0) as i64;
            let bpm = body[12] as i64;
            let n = body[13] as usize;
            let rr = (0..n).filter_map(|i| u16le(body, 14 + 2 * i)).filter(|&v| v != 0).map(|v| v as i64).collect();
            Packet::Realtime { ts, bpm, rr_ms: rr }
        }
        packet::HISTORICAL => {
            let version = body[5];
            let ts = u32le(body, 11).map(|v| v as i64);
            if (version == 24 || version == 12) && body.len() >= 84 {
                let n = body[22] as usize;
                let rr = (0..n.min(4)).filter_map(|i| u16le(body, 23 + 2 * i)).filter(|&v| v != 0).map(|v| v as i64).collect();
                let hr = body[21] as i64;
                let g = (f32le(body, 40), f32le(body, 44), f32le(body, 48));
                let gravity = match g {
                    (Some(x), Some(y), Some(z)) if x.is_finite() && y.is_finite() && z.is_finite() => Some((x, y, z)),
                    _ => None,
                };
                Packet::History(HistSecond {
                    ts: ts.unwrap_or(0),
                    bpm: (hr != 0).then_some(hr), // hr 0 is the startup placeholder (NOOP skips it)
                    rr_ms: rr,
                    gravity,
                    skin_contact: Some(body[55]),
                    spo2: Some((u16le(body, 68).unwrap() as i64, u16le(body, 70).unwrap() as i64)),
                    skin_temp_raw: u16le(body, 72).map(|v| v as i64),
                    resp_raw: u16le(body, 80).map(|v| v as i64),
                })
            } else {
                Packet::HistoryUnmapped { version, ts }
            }
        }
        packet::METADATA if body.len() >= 7 => match body[6] {
            1 => Packet::HistoryStart,
            2 if body.len() >= 25 => {
                let mut ack = [0u8; 8];
                ack.copy_from_slice(&body[17..25]);
                Packet::HistoryEnd { unix: u32le(body, 7).unwrap_or(0) as i64, ack }
            }
            3 => Packet::HistoryComplete,
            _ => Packet::Other { ptype },
        },
        packet::EVENT if body.len() >= 7 => {
            let kind = body[6];
            if kind == 3 && body.len() >= 27 {
                return Packet::Battery {
                    soc: u16le(body, 17).unwrap() as f64 / 10.0,
                    mv: u16le(body, 21).map(|v| v as i64),
                    charging: Some(body[26] & 1 == 1),
                };
            }
            Packet::Event { kind, ts: u32le(body, 8).map(i64::from) }
        }
        _ => Packet::Other { ptype },
    }
}

/// A plausible strap timestamp (NOOP's #547 ingest gate, simplified): after 2020-01-01 and not more than
/// a day ahead of now. A strap with a lost clock reports small numbers; those seconds are not banked.
pub fn plausible_ts(ts: i64, now: i64) -> bool {
    ts >= 1_577_836_800 && ts <= now + 86_400
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(s: &str) -> Vec<u8> {
        (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
    }

    // Frames from NOOP's own golden fixtures (Packages/WhoopProtocol/Tests/.../golden.json).
    const RT: &str = "aa1800ff28000f3de10100003c01e8030000000000000000c64efbea";
    const META_START: &str = "aa07006b3100012366efad";
    const BATT_FAIL: &str = "aa0f00c324141a0000a9010000000052cd1a49";
    const EVENT46: &str = "aa0c00fc30012e0019d67e67f21241bd";
    const HIST24: &str = "aa5a008e2f18000000000000f153650000000000003c01e8030000000000000000dc053075000000cdcc4c3dcdcccc3d5a657e3f00000040cdcc4c3dcdcccc3d5a657e3f504668428403200364006400b80bb80b00000000000009cde785";

    #[test]
    fn golden_frames_verify() {
        for f in [RT, META_START, BATT_FAIL, EVENT46, HIST24] {
            assert!(frame_ok(&hex(f)), "{f}");
        }
        let mut bad = hex(RT);
        bad[12] ^= 1;
        assert!(!frame_ok(&bad));
    }

    #[test]
    fn realtime_hr_matches_noop_golden() {
        assert_eq!(decode(&hex(RT)), Packet::Realtime { ts: 31_538_447, bpm: 60, rr_ms: vec![1000] });
    }

    #[test]
    fn history_v24_matches_noop_golden() {
        let Packet::History(h) = decode(&hex(HIST24)) else { panic!() };
        assert_eq!(h.ts, 1_700_000_000);
        assert_eq!(h.bpm, Some(60));
        assert_eq!(h.rr_ms, vec![1000]);
        assert!((h.gravity.unwrap().0 - 0.05).abs() < 1e-6);
        assert_eq!(h.spo2, Some((18000, 17000)));
        assert_eq!(h.skin_temp_raw, Some(900));
        assert_eq!(h.resp_raw, Some(3000));
    }

    #[test]
    fn metadata_event_and_failed_battery() {
        assert_eq!(decode(&hex(META_START)), Packet::HistoryStart);
        assert_eq!(decode(&hex(EVENT46)), Packet::Event { kind: 46, ts: Some(0x677e_d619) });
        assert!(matches!(decode(&hex(BATT_FAIL)), Packet::Response { cmd: 26, result: 0, .. }));
    }

    #[test]
    fn command_frames_round_trip_and_history_end_ack() {
        let f = command_frame(7, Cmd::GetBatteryLevel, &[0]);
        assert!(frame_ok(&f));
        assert_eq!(&f[4..7], &[35, 7, 26]);
        // A constructed HISTORY_END: meta 2, unix at 7, trim cursor block at 17..25.
        let mut inner = vec![packet::METADATA, 0, 2];
        inner.extend_from_slice(&1_700_000_000u32.to_le_bytes());
        inner.extend_from_slice(&[0; 6]);
        inner.extend_from_slice(&[1, 2, 3, 4, 5, 6, 7, 8]);
        let len = (inner.len() + 4) as u16;
        let lb = len.to_le_bytes();
        let mut fr = vec![0xAA, lb[0], lb[1], crc8(&lb)];
        fr.extend_from_slice(&inner);
        fr.extend_from_slice(&crc32(&inner).to_le_bytes());
        assert!(frame_ok(&fr));
        let Packet::HistoryEnd { unix, ack } = decode(&fr) else { panic!() };
        assert_eq!(unix, 1_700_000_000);
        assert_eq!(history_ack_payload(&ack), vec![1, 1, 2, 3, 4, 5, 6, 7, 8]);
    }

    #[test]
    fn reassembler_handles_fragments_garbage_and_corruption() {
        let mut r = Reassembler::default();
        let a = hex(RT);
        let b = hex(HIST24);
        let mut corrupt = hex(META_START);
        corrupt[8] ^= 0xFF;
        let mut stream = vec![0x01, 0x02];
        stream.extend_from_slice(&a);
        stream.extend_from_slice(&corrupt);
        stream.extend_from_slice(&b);
        let mut got = Vec::new();
        for c in stream.chunks(7) {
            got.extend(r.push(c));
        }
        assert_eq!(got, vec![a, b]);
        assert!(r.rejected >= 1);
    }

    #[test]
    fn rename_payload_follows_noop_and_clamps_on_a_char_boundary() {
        assert_eq!(advertising_name_payload(" Taisun ").unwrap(), [vec![0, 0], b"Taisun".to_vec(), vec![0]].concat());
        let long = "é".repeat(20); // 40 bytes
        let p = advertising_name_payload(&long).unwrap();
        assert_eq!(p.len(), 2 + 24 + 1);
        assert!(std::str::from_utf8(&p[2..p.len() - 1]).is_ok());
        assert!(advertising_name_payload("   ").is_none());
        assert!(advertising_name_payload("a\nb").is_none());
        let f = command_frame(3, Cmd::SetAdvertisingNameHarvard, &advertising_name_payload("X").unwrap());
        assert!(frame_ok(&f));
        assert_eq!(f[6], 77);
    }

    #[test]
    fn name_version_and_acks_decode_like_noop() {
        assert_eq!(advertising_name(b"\x00WHOOP 4C1234\x00\x00").as_deref(), Some("WHOOP 4C1234"));
        assert_eq!(advertising_name(&[0, 1, 2]), None);
        assert_eq!(rename_ack(Some(1)), "Renamed. Your strap restarts to apply the new name.");
        assert!(rename_ack(None).contains("reconnects"));
        // REPORT_VERSION_INFO: B[2] then fw_harvard 41.17.3.0, fw_boylston after (body = NOOP's pay[2..]).
        let mut body = vec![0u8];
        for v in [41u32, 17, 3, 0, 1, 2, 3, 4] {
            body.extend_from_slice(&v.to_le_bytes());
        }
        assert_eq!(firmware_version(&body).as_deref(), Some("41.17.3.0"));
        assert_eq!(firmware_version(&body[..29]).as_deref(), Some("41.17.3.0"));
        assert_eq!(firmware_version(&body[..20]), None);
    }

    #[test]
    fn strap_clock_reads_the_u32_at_the_payload_start() {
        assert_eq!(strap_clock(&[0x00, 0xF1, 0x53, 0x65, 9, 9]), Some(1_700_000_000));
        assert_eq!(strap_clock(&[1, 2, 3]), None);
    }

    #[test]
    fn feature_flag_records_fail_closed() {
        assert_eq!(flag_count(&[1, 16, 0]), Some(16));
        assert_eq!(flag_count(&[1]), None);
        assert_eq!(flag_record(&[1, 3, 1, b'h', b'r', 0, 0]), Some(FlagRecord::Key { index: 3, name: "hr".into() }));
        assert_eq!(flag_record(&[1, 0xFF]), Some(FlagRecord::End));
        assert_eq!(flag_record(&[1, 4, 0]), Some(FlagRecord::EmptySlot { index: 4 }));
        assert_eq!(flag_record(&[1, 4, 1, 0]), None);
        assert_eq!(flag_record(&[1, 4, 1, 0xC3, 0xA9]), None);
        assert_eq!(flag_record(&[1]), None);
    }

    #[test]
    fn clock_alarm_payloads() {
        let [a, b] = set_clock_payloads(0x0102_0304);
        assert_eq!(a, vec![4, 3, 2, 1, 0, 0, 0, 0]);
        assert_eq!(b.len(), 9);
        assert_eq!(alarm_payload(1), vec![1, 1, 0, 0, 0, 0, 0, 0, 0]);
        assert!(!plausible_ts(31_538_447, 1_800_000_000));
    }
}
