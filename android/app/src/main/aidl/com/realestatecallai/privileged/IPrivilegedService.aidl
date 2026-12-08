package com.realestatecallai.privileged;

// Privileged helper running as the shell user (uid 2000).
// Launcher-agnostic: today it is started by Shizuku (UserService); a future
// in-app launcher (own wireless-ADB / app_process) can host the same class.
interface IPrivilegedService {
    // Reserved by Shizuku for unbind/destroy.
    void destroy() = 16777114;

    // Capture modes:
    //   0 = VOICE_CALL (both sides mixed, mono)
    //   1 = UPLINK + DOWNLINK (stereo: left = you, right = caller)
    //   2 = VOICE_COMMUNICATION mic + DOWNLINK (stereo: left = you, right = caller)
    // Falls back down the ladder when the requested mode cannot open.
    // Returns the read end of a pipe streaming interleaved PCM16 little-endian
    // at sampleRate with activeChannels() channels, or null on failure.
    ParcelFileDescriptor startCapture(int mode, int sampleRate) = 1;
    void stopCapture() = 2;
    int activeMode() = 3;
    int activeChannels() = 4;
    String lastError() = 5;

    // Opens a source for ~1 s; returns non-zero sample count, or -1 if it cannot open.
    int probe(int audioSource, int sampleRate) = 6;

    int uid() = 7;

    // Runs a shell command as uid 2000 and returns stdout+stderr (first 64 KB).
    String exec(String command) = 8;

    // Per-channel flags from AudioRecord: true when Android silenced the client.
    boolean[] silencedChannels() = 9;
}
