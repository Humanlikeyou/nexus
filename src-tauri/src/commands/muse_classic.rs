//! N3: Muse 2 Classic firmware pieces for the live reader (`muse.rs`): the start-up command plan,
//! control-reply assembly (wait for each `rc` instead of a fixed sleep) and the battery telemetry
//! characteristic `273e000b`. Classic only: there is no Athena (Muse S Gen 2 / fw 4.x) decoder in the live path.
//!
//! Derived from muse-rs (https://github.com/eugenehp/muse-rs, Apache-2.0, Copyright 2026 Eugene
//! Hauptmann), `src/protocol.rs`, `src/parse.rs` and `src/muse_client.rs` at commit 36f4f75, by way of
//! our muse-adopt draft (`classic.rs`). The preset table (`p21` EEG only, `p20` EEG + AUX, `p50` EEG +
//! PPG) and the `h -> s -> preset -> d` order are muse-rs's, measured on hardware by its author, NOT
//! re-measured here: NEEDS A HEADSET CHECK. See resources/third-party/neuro/NOTICES.md.

use std::time::Duration;

/// Telemetry (battery, fuel gauge, temperature) characteristic prefix.
pub const TELEMETRY_PREFIX: [u8; 4] = [0x27, 0x3e, 0x00, 0x0b];
/// The kv key the console writes before a session: "1" = following Brain (AUX wanted), anything else = PPG.
pub const STREAM_AUX_KEY: &str = "muse.stream_aux";
/// How long a control command may wait for its `{"rc":..}` reply before we go on (the old fixed sleep was 150 ms).
pub const REPLY_TIMEOUT: Duration = Duration::from_millis(400);
/// With `p20`, AUX packets should flow within this long of the first EEG packet; if not, fall back to `p50`.
pub const AUX_CHECK: Duration = Duration::from_secs(4);

/// F1: what to ask the headset for. Following Brain wants AUX (`p20`); everything else, including no
/// saved choice or an unreadable one, wants PPG (`p50`, the N2 behaviour). Classic cannot do both.
pub fn wanted_from_kv(value: Option<&str>) -> Wanted {
    let aux = value.map(str::trim) == Some("1");
    Wanted { ppg: !aux, aux }
}

/// F1 fallback: true once, when the plan promised AUX, EEG has flowed for `AUX_CHECK` and no AUX packet came.
pub fn aux_fallback_due(plan_delivers_aux: bool, aux_packets: u64, since_first_eeg: Duration, already: bool) -> bool {
    plan_delivers_aux && !already && aux_packets == 0 && since_first_eeg >= AUX_CHECK
}

/// The commands that move a running stream back to the N2 preset (EEG + PPG).
pub const FALLBACK_COMMANDS: [&str; 4] = ["h", "p50", "s", "d"];

/// Length-prefixed command frame: `[len, ascii.., 0x0a]`, len counts the newline. Identical to our
/// `muse_cmd` (checked in tests; the live path keeps `muse_cmd`).
#[cfg(test)]
pub fn encode_command(cmd: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(cmd.len() + 2);
    out.push((cmd.len() + 1) as u8);
    out.extend_from_slice(cmd.as_bytes());
    out.push(0x0a);
    out
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Wanted {
    pub ppg: bool,
    pub aux: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StartPlan {
    /// Commands in order. Each (except `L1`) is answered with a JSON `rc`; wait for it, do not sleep.
    pub commands: Vec<&'static str>,
    /// What the chosen preset actually delivers.
    pub delivers_aux: bool,
    pub delivers_ppg: bool,
    /// The caller asked for something the preset cannot give (Classic: PPG and AUX are exclusive).
    pub dropped: Option<&'static str>,
}

/// Classic: PPG wins over AUX because `p50` and `p20` are separate presets. Our reader today sends
/// `p50` only, so AUX is subscribed but - per muse-rs's table - should stay silent. UNVERIFIED on
/// our headset; the first hardware check is "does 273e0007 produce packets under p50?".
pub fn classic_plan(w: Wanted) -> StartPlan {
    let (preset, delivers_aux, delivers_ppg, dropped) = match (w.ppg, w.aux) {
        (true, true) => ("p50", false, true, Some("aux: Classic cannot stream PPG and AUX together")),
        (true, false) => ("p50", false, true, None),
        (false, true) => ("p20", true, false, None),
        (false, false) => ("p21", false, false, None),
    };
    StartPlan { commands: vec!["h", "s", preset, "d"], delivers_aux, delivers_ppg, dropped }
}

/// Assembles the headset's JSON replies, which arrive as `[len, text..]` fragments split across
/// notifications. Returns the object when its closing brace arrives; text before the first `{` is
/// discarded so a stale tail cannot corrupt the next object.
#[derive(Default)]
pub struct ControlAccumulator {
    buf: String,
    depth: usize,
}

impl ControlAccumulator {
    pub fn new() -> Self {
        Self::default()
    }

    /// Feed one raw control notification (length byte first).
    pub fn push_raw(&mut self, raw: &[u8]) -> Option<String> {
        if raw.len() < 2 {
            return None;
        }
        self.push(&String::from_utf8_lossy(&raw[1..]))
    }

    pub fn push(&mut self, fragment: &str) -> Option<String> {
        for ch in fragment.chars() {
            match ch {
                '{' => {
                    if self.depth == 0 {
                        self.buf.clear();
                    }
                    self.depth += 1;
                    self.buf.push(ch);
                }
                '}' if self.depth > 0 => {
                    self.buf.push(ch);
                    self.depth -= 1;
                    if self.depth == 0 {
                        return Some(std::mem::take(&mut self.buf));
                    }
                }
                _ if self.depth > 0 => self.buf.push(ch),
                _ => {}
            }
        }
        None
    }
}

/// `rc` from a reply object: `Some(0)` accepted, `Some(n)` refused, `None` no field.
/// Hand-rolled (std only), tested below; it only reads the integer after `"rc":`.
pub fn reply_rc(json: &str) -> Option<i64> {
    let at = json.find("\"rc\"")?;
    let rest = json[at + 4..].trim_start().strip_prefix(':')?.trim_start();
    let end = rest.find(|c: char| !(c.is_ascii_digit() || c == '-')).unwrap_or(rest.len());
    rest[..end].parse().ok()
}

#[derive(Debug, Clone, PartialEq)]
pub struct Telemetry {
    pub sequence: u16,
    /// Battery percent.
    pub battery_pct: f64,
    pub fuel_gauge_mv: f64,
    pub temperature_raw: u16,
}

/// Classic `273e000b`: five big-endian u16 (seq, battery/512, fuel*2.2 mV, unused, temp raw).
pub fn parse_telemetry(d: &[u8]) -> Option<Telemetry> {
    if d.len() < 10 {
        return None;
    }
    let u = |i: usize| u16::from_be_bytes([d[i], d[i + 1]]);
    Some(Telemetry {
        sequence: u(0),
        battery_pct: u(2) as f64 / 512.0,
        fuel_gauge_mv: u(4) as f64 * 2.2,
        temperature_raw: u(8),
    })
}

/// Reference 12-bit big-endian unpack (muse-rs `decode_unsigned_12bit` + `decode_eeg_samples`), test only.
#[cfg(test)]
pub fn decode_eeg_samples(payload: &[u8]) -> Vec<f64> {
    let mut raw = Vec::with_capacity(payload.len() * 2 / 3);
    let mut i = 0;
    while i < payload.len() {
        if i + 1 < payload.len() {
            raw.push(((payload[i] as u16) << 4) | ((payload[i + 1] as u16) >> 4));
        }
        if i + 2 < payload.len() {
            raw.push((((payload[i + 1] as u16) & 0x0F) << 8) | payload[i + 2] as u16);
        }
        i += 3;
    }
    raw.into_iter().map(|n| 0.48828125 * (n as f64 - 2048.0)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Our reader's `parse_eeg_packet` and `muse_cmd`, copied verbatim from muse.rs (N2) so we can
    /// prove the live decoder already matches muse-rs (no change to it in N3).
    fn ours_parse_eeg_packet(data: &[u8]) -> Vec<f64> {
        let mut samples = Vec::with_capacity(12);
        let sample_bytes = &data[2..];
        let mut bit_offset = 0;
        for _ in 0..12 {
            let byte_idx = bit_offset / 8;
            let bit_idx = bit_offset % 8;
            if byte_idx + 1 >= sample_bytes.len() {
                break;
            }
            let raw = if bit_idx <= 4 {
                (((sample_bytes[byte_idx] as u16) << 8 | sample_bytes[byte_idx + 1] as u16) >> (4 - bit_idx)) & 0x0FFF
            } else {
                let triple = (sample_bytes[byte_idx] as u32) << 16
                    | (sample_bytes[byte_idx + 1] as u32) << 8
                    | if byte_idx + 2 < sample_bytes.len() { sample_bytes[byte_idx + 2] as u32 } else { 0 };
                ((triple >> (12 - (bit_idx - 4))) & 0x0FFF) as u16
            };
            samples.push(0.48828125 * (raw as f64 - 2048.0));
            bit_offset += 12;
        }
        samples
    }

    fn ours_muse_cmd(cmd: &str) -> Vec<u8> {
        let cmd_bytes = cmd.as_bytes();
        let len = (cmd_bytes.len() + 1) as u8;
        let mut buf = Vec::with_capacity(cmd_bytes.len() + 2);
        buf.push(len);
        buf.extend_from_slice(cmd_bytes);
        buf.push(0x0a);
        buf
    }

    /// xorshift so the test is deterministic and dependency free
    fn rng(seed: &mut u64) -> u8 {
        *seed ^= *seed << 13;
        *seed ^= *seed >> 7;
        *seed ^= *seed << 17;
        (*seed >> 24) as u8
    }

    #[test]
    fn our_12_bit_eeg_parser_matches_the_muse_rs_reference_on_random_packets() {
        let mut seed = 0x9E3779B97F4A7C15u64;
        for _ in 0..5000 {
            let mut pkt = [0u8; 20];
            for b in pkt.iter_mut() {
                *b = rng(&mut seed);
            }
            let theirs = decode_eeg_samples(&pkt[2..]);
            let ours = ours_parse_eeg_packet(&pkt);
            assert_eq!(theirs.len(), 12);
            assert_eq!(ours, theirs, "packet {pkt:02x?}");
        }
    }

    #[test]
    fn command_framing_matches_ours() {
        for c in ["p50", "p20", "p21", "s", "d", "h", "dc001"] {
            assert_eq!(encode_command(c), ours_muse_cmd(c));
        }
        assert_eq!(encode_command("d"), [0x02, b'd', b'\n']);
    }

    #[test]
    fn classic_plan_picks_the_preset_for_what_is_wanted() {
        let p = |ppg, aux| classic_plan(Wanted { ppg, aux });
        assert_eq!(p(false, false).commands, ["h", "s", "p21", "d"]);
        let aux = p(false, true);
        assert_eq!((aux.commands[2], aux.delivers_aux, aux.delivers_ppg), ("p20", true, false));
        let ppg = p(true, false);
        assert_eq!((ppg.commands[2], ppg.delivers_ppg), ("p50", true));
        let both = p(true, true);
        assert_eq!((both.commands[2], both.delivers_aux, both.dropped.is_some()), ("p50", false, true));
    }

    #[test]
    fn control_replies_assemble_across_fragments_and_ignore_stale_text() {
        let mut a = ControlAccumulator::new();
        assert_eq!(a.push("garbage}{\"fw\":\"3.1."), None);
        let json = a.push("19\",\"rc\":0}").unwrap();
        assert_eq!(json, "{\"fw\":\"3.1.19\",\"rc\":0}");
        assert_eq!(reply_rc(&json), Some(0));
        // nested braces
        assert_eq!(a.push("{\"a\":{\"b\":1},\"rc\":255}").map(|j| reply_rc(&j)), Some(Some(255)));
        // raw notification: length byte then text
        let mut raw = vec![5u8];
        raw.extend_from_slice(b"{\"rc\":0}");
        assert!(a.push_raw(&raw).is_some());
        assert_eq!(reply_rc("{\"x\":1}"), None);
        assert_eq!(reply_rc("{\"rc\": -2}"), Some(-2));
    }

    #[test]
    fn telemetry_decodes_battery_percent() {
        let mut d = vec![0u8; 20];
        d[0..2].copy_from_slice(&7u16.to_be_bytes());
        d[2..4].copy_from_slice(&(512u16 * 87).to_be_bytes());
        d[4..6].copy_from_slice(&1800u16.to_be_bytes());
        d[8..10].copy_from_slice(&321u16.to_be_bytes());
        let t = parse_telemetry(&d).unwrap();
        assert_eq!((t.sequence, t.battery_pct, t.temperature_raw), (7, 87.0, 321));
        assert!((t.fuel_gauge_mv - 3960.0).abs() < 1e-9);
        assert!(parse_telemetry(&d[..9]).is_none());
    }

    #[test]
    fn following_brain_asks_for_aux_and_everything_else_keeps_ppg() {
        assert_eq!(classic_plan(wanted_from_kv(Some("1"))).commands, ["h", "s", "p20", "d"]);
        for v in [None, Some("0"), Some(""), Some("true"), Some("{bad")] {
            let p = classic_plan(wanted_from_kv(v));
            assert_eq!((p.commands[2], p.delivers_ppg, p.delivers_aux), ("p50", true, false), "{v:?}");
        }
        assert_eq!(wanted_from_kv(Some(" 1\n")), Wanted { ppg: false, aux: true });
    }

    #[test]
    fn the_aux_fallback_fires_once_only_when_aux_was_promised_and_never_came() {
        let t = AUX_CHECK;
        assert!(aux_fallback_due(true, 0, t, false));
        assert!(!aux_fallback_due(true, 0, t - Duration::from_millis(1), false));
        assert!(!aux_fallback_due(true, 3, t, false));
        assert!(!aux_fallback_due(false, 0, t, false));
        assert!(!aux_fallback_due(true, 0, t, true));
        assert_eq!(FALLBACK_COMMANDS[1], "p50");
    }
}
