# Bundled Speech Transcriber

`whisper-cli` plus its versioned shared libraries are the transcriber binary Voice Input runs
locally (`src/main/speech-voice.ts`). They are Linux x86_64 glibc builds.

- Provenance: built from [whisper.cpp](https://github.com/ggml-org/whisper.cpp) v1.9.6
  (`libwhisper.so.1.9.6`, `libggml*.so.1.2.0`).
- Licence: MIT (whisper.cpp and ggml).
- Shared libraries load from this directory only: every binary carries `RUNPATH=$ORIGIN`
  (the `ggml` CMake build also embeds its build directory, so the build path was removed and the
  entry truncated to `$ORIGIN` in place with a byte patch of the ELF runpath string).
