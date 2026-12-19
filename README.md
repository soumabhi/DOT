<div align="center">
  <img src="android/app/src/main/res/drawable-nodpi/solo_launcher_art.png" width="88" alt="DOT mascot logo" />
  <h1>DOT</h1>
  <p><strong>Record a conversation. Read it back. Ask DOT what was said.</strong></p>
  <p>An Android app for two-sided call recordings, speaker-named transcripts, Hinglish meeting notes, and smart reminders.</p>
</div>

## DOT on Android

Screenshots captured directly from DOT on a Realme phone and presented in Android-style frames.

### Record and ask

<div align="center">
  <img src="docs/screenshots/android-frame-dot-recordings.webp" width="224" alt="Recordings home with the empty Starred filter" />
  <img src="docs/screenshots/android-frame-dot-ask.webp" width="224" alt="Ask DOT with voice and text input" />
  <img src="docs/screenshots/android-frame-dot-search.webp" width="224" alt="Recording search with a demo query and no results" />
</div>

### Configure calls and set reminders

<div align="center">
  <img src="docs/screenshots/android-frame-dot-settings.webp" width="174" alt="Recording and transcription preferences" />
  <img src="docs/screenshots/android-frame-dot-setup.webp" width="174" alt="Recorder readiness checklist" />
  <img src="docs/screenshots/android-frame-dot-reminders.webp" width="174" alt="Empty reminders list" />
  <img src="docs/screenshots/android-frame-dot-reminder-editor.webp" width="174" alt="Blank reminder editor" />
</div>

## What you can do

- **Standalone two-sided call recording.** Works without Shizuku or root using a built-in helper with one-tap setup, automatic recovery after stops/reboots, and banking-safe mode that hides Developer Options after starting.
- **High-quality audio & smart call handling.** Records in Opus 64 kbps stereo by default (plus AAC, HE-AAC, AMR-WB, AMR-NB, and WAV), with automatic microphone fallback if uplink audio is silent, skip-ringing for outgoing calls, call-waiting selection, and optional spoken consent notices.
- **Offline speech recognition in Hindi, Odia, Hinglish & English.** Transcribes 100% on-device at zero API cost using **Indic-Transcribe Flex (INT8)** over ONNX Runtime (defaulting to Romanized Hinglish output with one-tap in-app model download, plus optional Gemini cloud transcription).
- **Minutes-style Summary & Transcript.** Review separate **Summary** (Hinglish recap, key points, decisions, action items, open questions powered by Gemini `3.5-flash-lite` / `4-hydrogen`) and **Transcript** (monochrome speaker turns auto-labeled `You` vs contact name, clickable timestamps, search, export, model switcher, and transcript delete).
- **Ask DOT & Ask this call.** One-tap mic listening or text input with crisp Hinglish bulleted answers, multi-day summary-first call memory, rolling conversation context, and clickable call/timestamp sources.
- **Smart meeting reminders.** Automatically schedules follow-up reminders from call notes (5 minutes early for meetings) and supports natural Hindi, Odia, Hinglish, and English reminder/alarm commands.
- **Built-in 5-call client gate.** First 5 recorded phone calls work seamlessly out of the box; unlimited call recording unlocks natively via **Settings → Code** (SHA-256 verified).

Call recording depends on the Android device and recorder helper setup (Wi-Fi is needed briefly during initial setup and after a reboot to start the helper, while recording itself works offline). Voice notes use the microphone directly.

## Build locally

Install the project’s JavaScript dependencies and set up an Android SDK before building. With a device or emulator connected:

```powershell
npm ci
npm run android
```
