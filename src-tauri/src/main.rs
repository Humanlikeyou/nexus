#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if std::env::args().nth(1).as_deref() == Some("mcp-life") {
        return nexus_lib::run_life_mcp();
    }
    nexus_lib::run()
}
