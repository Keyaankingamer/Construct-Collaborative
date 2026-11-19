// Release builds are Windows GUI apps: without this, Windows opens a console window next to the
// app, and closing it kills the app. Debug builds keep the console for logs.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() { construct_collab_lib::run() }
