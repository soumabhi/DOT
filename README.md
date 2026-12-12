<div align="center">
  <img src="android/app/src/main/res/drawable-nodpi/solo_launcher_art.png" width="88" alt="DOT mascot logo" />
  <h1>DOT</h1>
  <p><strong>Record a conversation. Read it back. Ask DOT what was said.</strong></p>
  <p>An Android app for call recordings, voice notes, and searchable transcripts.</p>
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

- **Record and revisit.** Save voice notes and supported phone calls. Play recordings back from the library and add notes.
- **Turn speech into text.** DOT routes Hindi-English and Odia-English audio to on-device Shruti models. Enable Sarvam for mixed-language fallback or Hinglish meeting notes.
- **Work from the conversation.** Review transcripts and summaries, search past calls, and ask DOT about a recording by typing or speaking.

Call recording depends on the Android device and recorder helper setup. Voice notes use the microphone directly.

## Build locally

Install the project’s JavaScript dependencies and set up an Android SDK before building. With a device or emulator connected:

```powershell
npm ci
npm run android
```
