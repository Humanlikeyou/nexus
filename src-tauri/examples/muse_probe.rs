//! First-contact check for a real Muse, with no app and no network.
//!
//!   cd src-tauri && cargo run --example muse_probe
//!
//! Scans for up to 30 s, connects to the first headset named Muse, logs its GATT table, then
//! records raw notifications for 30 s under preset p50 (what the app sends) and 30 s under p20
//! (the published EEG + AUX preset), and disconnects. Files go to `<app data>/muse/`, private to
//! this user: `muse-gatt-<date>.log` and `muse-capture-<time>.jsonl`.
//! Writes to the headset only the app's own commands: a preset, `s`, `d` and `h`.
//!
//!   cargo run --example muse_probe -- eyes
//!
//! For an eyes-closed test of the AUX electrode: on p50, 30 s labelled `eyes_open`, then 30 s
//! labelled `eyes_closed`, with a printed prompt and a terminal bell at each change.
//!
//!   cargo run --example muse_probe -- artifacts
//!
//! Artifact tuning (Neuro N3 fixes, prompt 31): on p50, about two minutes: 30 s still, 10 blinks, 5 jaw clenches,
//! looking left and right 5 times, 30 s eyes closed. Every cue is spoken aloud in Amara's voice (render it once with
//! `scripts/render-probe-cues.py`; falls back to macOS `say`, offline either way) and written into the capture as
//! `{"event":"cue","label":..,"t_ms":..}`, so the fit knows exactly when each event was asked for.

use btleplug::api::{Central, Manager as _, Peripheral as _, ScanFilter, WriteType};
use btleplug::platform::{Adapter, Manager, Peripheral};
use futures::StreamExt;
use nexus_lib::test_support::muse::{
    append_gatt_log, characteristic_name, is_control_characteristic, is_data_characteristic,
    muse_cmd, muse_data_dir,
};
use serde_json::json;
use std::collections::BTreeMap;
use std::io::{BufWriter, Write};
use std::time::{Duration, Instant};

const SCAN_LIMIT: Duration = Duration::from_secs(30);
const CONNECT_LIMIT: Duration = Duration::from_secs(20);

struct Phase {
    label: &'static str,
    preset: &'static str,
    prompt: &'static str,
    /** How long the phase records. */
    secs: u64,
    /** Spoken cues inside the phase: (ms from the phase start, cue label, words). */
    cues: &'static [(u64, &'static str, &'static str)],
}

const PRESET_PHASES: [Phase; 2] = [
    Phase {
        label: "p50",
        preset: "p50",
        prompt: "recording with preset p50",
        secs: 30,
        cues: &[],
    },
    Phase {
        label: "p20",
        preset: "p20",
        prompt: "recording with preset p20",
        secs: 30,
        cues: &[],
    },
];

const EYES_PHASES: [Phase; 2] = [
    Phase {
        label: "eyes_open",
        preset: "p50",
        prompt: "EYES OPEN: look ahead and stay still",
        secs: 30,
        cues: &[],
    },
    Phase {
        label: "eyes_closed",
        preset: "p50",
        prompt: "EYES CLOSED: close them now, and open them at the next bell",
        secs: 30,
        cues: &[],
    },
];

const BLINKS: [(u64, &str, &str); 10] = [
    (2000, "blink", "blink"), (5000, "blink", "blink"), (8000, "blink", "blink"), (11000, "blink", "blink"), (14000, "blink", "blink"),
    (17000, "blink", "blink"), (20000, "blink", "blink"), (23000, "blink", "blink"), (26000, "blink", "blink"), (29000, "blink", "blink"),
];
const CLENCHES: [(u64, &str, &str); 10] = [
    (2000, "jaw", "clench"), (3500, "jaw_release", "relax"), (7000, "jaw", "clench"), (8500, "jaw_release", "relax"),
    (12000, "jaw", "clench"), (13500, "jaw_release", "relax"), (17000, "jaw", "clench"), (18500, "jaw_release", "relax"),
    (22000, "jaw", "clench"), (23500, "jaw_release", "relax"),
];
const LOOKS: [(u64, &str, &str); 10] = [
    (2000, "look_left", "look left"), (4500, "look_right", "look right"), (7000, "look_left", "look left"), (9500, "look_right", "look right"),
    (12000, "look_left", "look left"), (14500, "look_right", "look right"), (17000, "look_left", "look left"), (19500, "look_right", "look right"),
    (22000, "look_left", "look left"), (24500, "look_right", "look right"),
];

const ARTIFACT_PHASES: [Phase; 5] = [
    Phase { label: "still", preset: "p50", prompt: "Sit still, eyes open, jaw loose. Thirty seconds.", secs: 30, cues: &[] },
    Phase { label: "blinks", preset: "p50", prompt: "Now blink once each time I say blink.", secs: 32, cues: &BLINKS },
    Phase { label: "jaw", preset: "p50", prompt: "Now clench your jaw when I say clench, and relax when I say relax.", secs: 27, cues: &CLENCHES },
    Phase { label: "looks", preset: "p50", prompt: "Now keep your head still and look left or right with your eyes, as I say.", secs: 27, cues: &LOOKS },
    Phase { label: "eyes_closed", preset: "p50", prompt: "Close your eyes and rest for thirty seconds. Open them at the bell.", secs: 30, cues: &[] },
];

/// The terminal bell, for prompts he can't read with his eyes closed; spoken too when `speak` is on.
fn announce(prompt: &str, secs: u64, speak: bool) {
    println!("\x07{prompt} ({secs} s)");
    let _ = std::io::stdout().flush();
    if speak {
        say(prompt);
    }
}

/// Speaks a cue in Amara's voice: the line pre-rendered by `scripts/render-probe-cues.py` (Amara Voice's Ming clone)
/// at `<app data>/muse/cues/<voice>/<slug>.wav`, played with `afplay`. A line without a file falls back to macOS
/// `say`. Offline either way; silently nothing where neither is available.
fn say(words: &str) {
    let cues = muse_data_dir().join("cues");
    let voice = std::fs::read_to_string(cues.join("voice.txt")).unwrap_or_default();
    let clip = cues.join(voice.trim()).join(format!("{}.wav", slug(words)));
    if !voice.trim().is_empty() && clip.is_file() {
        let _ = std::process::Command::new("afplay").arg(&clip).spawn();
    } else {
        let _ = std::process::Command::new("say").arg("-r").arg("190").arg(words).spawn();
    }
}

/// Same as the render script's slug: lowercase, runs of anything but a-z / 0-9 become `_`, trimmed, 60 chars.
fn slug(text: &str) -> String {
    let mut out = String::new();
    for ch in text.to_lowercase().chars() {
        if ch.is_ascii_lowercase() || ch.is_ascii_digit() {
            out.push(ch);
        } else if !out.ends_with('_') {
            out.push('_');
        }
    }
    out.trim_matches('_').chars().take(60).collect()
}

async fn find_muse(adapter: &Adapter) -> Result<Option<Peripheral>, String> {
    adapter
        .start_scan(ScanFilter::default())
        .await
        .map_err(|e| format!("scan failed: {e}"))?;
    let deadline = Instant::now() + SCAN_LIMIT;
    let found = 'scan: loop {
        for p in adapter.peripherals().await.map_err(|e| e.to_string())? {
            let name = p
                .properties()
                .await
                .ok()
                .flatten()
                .and_then(|x| x.local_name);
            if name.is_some_and(|n| n.to_lowercase().contains("muse")) {
                break 'scan Some(p);
            }
        }
        if Instant::now() >= deadline {
            break None;
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    };
    let _ = adapter.stop_scan().await;
    Ok(found)
}

async fn send(peripheral: &Peripheral, cmd: &str) -> Result<(), String> {
    let chars = peripheral.characteristics();
    let control = chars
        .iter()
        .find(|c| is_control_characteristic(&c.uuid))
        .ok_or("no control characteristic")?;
    peripheral
        .write(control, &muse_cmd(cmd), WriteType::WithoutResponse)
        .await
        .map_err(|e| format!("write {cmd} failed: {e}"))?;
    tokio::time::sleep(Duration::from_millis(150)).await;
    Ok(())
}

async fn capture(peripheral: &Peripheral, phases: &[Phase], speak: bool) -> Result<(), String> {
    peripheral
        .discover_services()
        .await
        .map_err(|e| format!("discovery failed: {e}"))?;
    let chars = peripheral.characteristics();
    let dir = muse_data_dir();
    let listing: Vec<_> = chars.iter().map(|c| (c.service_uuid, c.uuid)).collect();
    let log = append_gatt_log(&dir, &listing).map_err(|e| e.to_string())?;
    println!(
        "{} characteristics, logged to {}",
        chars.len(),
        log.display()
    );

    let path = dir.join(format!(
        "muse-capture-{}.jsonl",
        chrono::Local::now().format("%Y-%m-%d-%H%M%S")
    ));
    let file = nexus_lib::test_support::private_open_options()
        .create_new(true)
        .write(true)
        .open(&path)
        .map_err(|e| e.to_string())?;
    let mut out = BufWriter::new(file);

    let mut notifications = peripheral
        .notifications()
        .await
        .map_err(|e| format!("notifications failed: {e}"))?;
    for ch in &chars {
        let wanted = is_data_characteristic(&ch.uuid) || is_control_characteristic(&ch.uuid);
        if wanted {
            let name = characteristic_name(&ch.uuid);
            match peripheral.subscribe(ch).await {
                Ok(()) => println!("subscribed {name}"),
                Err(e) => println!("could not subscribe {name}: {e}"),
            }
        }
    }
    tokio::time::sleep(Duration::from_millis(250)).await;

    let start = Instant::now();
    let mut running = None;
    'phases: for phase in phases {
        let Phase { label, preset, .. } = *phase;
        // Streaming carries on across phases that share a preset, so nothing is lost between them.
        if running != Some(preset) {
            if running.is_some() {
                send(peripheral, "h").await?;
            }
            for cmd in [preset, "s", "d"] {
                send(peripheral, cmd).await?;
            }
            running = Some(preset);
        }
        announce(phase.prompt, phase.secs, speak);
        let marker = json!({
            "event": "phase",
            "label": label,
            "preset": preset,
            "t_ms": start.elapsed().as_millis() as u64,
        });
        writeln!(out, "{marker}").map_err(|e| e.to_string())?;
        let mut counts: BTreeMap<&str, u64> = BTreeMap::new();
        let phase_start = tokio::time::Instant::now();
        let deadline = phase_start + Duration::from_secs(phase.secs);
        let mut cues = phase.cues.iter().peekable();
        loop {
            let next_cue = cues.peek().map(|(at, _, _)| phase_start + Duration::from_millis(*at)).unwrap_or(deadline);
            tokio::select! {
                _ = tokio::time::sleep_until(deadline) => break,
                _ = tokio::time::sleep_until(next_cue), if cues.peek().is_some() => {
                    let (_, cue, words) = cues.next().expect("peeked");
                    if speak {
                        say(words);
                    }
                    println!("  {words}");
                    let mark = json!({ "event": "cue", "label": cue, "phase": label, "t_ms": start.elapsed().as_millis() as u64 });
                    writeln!(out, "{mark}").map_err(|e| e.to_string())?;
                }
                _ = tokio::signal::ctrl_c() => {
                    println!("stopping early");
                    print_counts(label, &counts);
                    break 'phases;
                }
                n = notifications.next() => {
                    let Some(n) = n else {
                        println!("the headset stopped sending");
                        print_counts(label, &counts);
                        break 'phases;
                    };
                    let stream = characteristic_name(&n.uuid);
                    *counts.entry(stream).or_default() += 1;
                    let line = json!({
                        "t_ms": start.elapsed().as_millis() as u64,
                        "stream": stream,
                        "uuid": n.uuid.to_string(),
                        "hex": hex::encode(&n.value),
                    });
                    writeln!(out, "{line}").map_err(|e| e.to_string())?;
                }
            }
        }
        print_counts(label, &counts);
    }
    println!("\x07done");
    if speak {
        say("Done. Thank you.");
    }
    let halted = send(peripheral, "h").await;
    out.flush().map_err(|e| e.to_string())?;
    println!("capture saved to {}", path.display());
    halted
}

fn print_counts(label: &str, counts: &BTreeMap<&str, u64>) {
    println!("packets in {label}: {counts:?}");
}

async fn run(phases: &[Phase], speak: bool) -> Result<bool, String> {
    let manager = Manager::new().await.map_err(|e| e.to_string())?;
    let adapter = manager
        .adapters()
        .await
        .map_err(|e| e.to_string())?
        .into_iter()
        .next()
        .ok_or("no Bluetooth adapter")?;
    println!("scanning for a Muse, up to {} s", SCAN_LIMIT.as_secs());
    let Some(peripheral) = find_muse(&adapter).await? else {
        println!("no Muse found");
        return Ok(false);
    };
    println!("found a Muse, connecting");
    tokio::time::timeout(CONNECT_LIMIT, peripheral.connect())
        .await
        .map_err(|_| "connect timed out".to_string())?
        .map_err(|e| format!("connect failed: {e}"))?;
    let captured = capture(&peripheral, phases, speak).await;
    let _ = tokio::time::timeout(Duration::from_secs(5), peripheral.disconnect()).await;
    println!("disconnected");
    captured.map(|()| true)
}

#[tokio::main]
async fn main() {
    let (phases, speak): (&[Phase], bool) = match std::env::args().nth(1).as_deref() {
        None => (&PRESET_PHASES, false),
        Some("eyes") => (&EYES_PHASES, false),
        Some("artifacts") => (&ARTIFACT_PHASES, true),
        Some(other) => {
            eprintln!("unknown mode {other:?}; the modes are `eyes` and `artifacts`");
            std::process::exit(64);
        }
    };
    let code = match run(phases, speak).await {
        Ok(true) => 0,
        Ok(false) => 2,
        Err(e) => {
            eprintln!("{e}");
            1
        }
    };
    std::process::exit(code);
}
