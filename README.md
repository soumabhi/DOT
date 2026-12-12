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
- **Offline speech recognition in Hindi, Odia, Hinglish & English.** Automatically detects the spoken language and transcribes on-device with Shruti models, with optional Sarvam and Google cloud support.
- **Minutes-style Summary & Transcript.** Review separate **Summary** and **Transcript** tabs with talk-time breakdowns, greeting-based speaker name suggestions, custom speaker naming, `Original` / `Roman Hinglish` / `Cleaned` views, and full-length 1-hour+ Hinglish recaps, decisions, action items, and clickable timestamps.
- **Ask DOT by voice or text.** Search across past calls or ask questions about a specific call with grounded answers, transcript citations, and voice replies.
- **Smart meeting reminders.** Detects dates and times from Hindi, Odia, Hinglish, and English phrases and schedules alerts on time, 2 minutes before, or 5 minutes before the meeting.
- **Offline QR device activation.** Optional hardware-bound approval through the companion DOT Admin app so clients can be activated offline via QR scan.

Call recording depends on the Android device and recorder helper setup (Wi-Fi is needed briefly during initial setup and after a reboot to start the helper, while recording itself works offline). Voice notes use the microphone directly.

## Build locally

Install the project’s JavaScript dependencies and set up an Android SDK before building. With a device or emulator connected:

```powershell
npm ci
npm run android
```
