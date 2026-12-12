<div align="center">
  <img src="android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_round.png" width="88" height="88" alt="DOT app icon" />
  <h1>DOT</h1>
  <p><strong>Record a conversation. Read it back. Ask DOT what was said.</strong></p>
  <p>An Android app for call recordings, voice notes, and searchable transcripts.</p>
</div>

## A look inside DOT

<div align="center">
  <img src="docs/screenshots/record.webp" width="244" alt="DOT Recordings screen with a voice note recording in progress" />
  <img src="docs/screenshots/playback.webp" width="244" alt="DOT voice note player with playback and transcription controls" />
  <img src="docs/screenshots/ask-dot.webp" width="244" alt="Ask DOT screen with suggested questions and voice controls" />
</div>

<p align="center"><sub>Android screenshots presented in iPhone-style frames.</sub></p>

## What you can do

- **Record and revisit.** Save voice notes and supported phone calls. Play recordings back from the library and add notes.
- **Turn speech into text.** Use DOT’s on-device Shruti paths for Hindi and Odia, or configure Sarvam or Google Gemini for cloud transcription.
- **Work from the conversation.** Review transcripts and summaries, search past calls, and ask DOT about a recording by typing or speaking.

Call recording depends on the Android device and recorder helper setup. Voice notes use the microphone directly.

## Build locally

Install the project’s JavaScript dependencies and set up an Android SDK before building. With a device or emulator connected:

```powershell
npm ci
npm run android
```
