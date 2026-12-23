<img src="./plugin/assets/icon.png" width="80" alt="">

# AI Voice Studio

[简体中文](README.zh-CN.md)

A community plugin for Cindy 0.1.180 or later. Ask Cindy to turn a script into speech or transcribe an audio recording you have permission to use.

## Try it

- “List the reference voices and tell me which combinations were tested.”
- “Read ‘Welcome to the studio’ with Qwen and save a new file named intro.wav.”
- “Check whether I have a transcription model before transcribing this attachment.”

## Tools

- `list_audio_models` returns a dated reference catalog and tested combinations at no charge. The host checks actual access on each request.
- `text_to_speech` accepts up to 1,200 UTF-16 code units and supports MP3 or WAV. Use a fresh ASCII file name. The returned path reflects the actual format. An existing external folder can be handed off via top-level `save_dir`. Otherwise the tool writes to the task folder.
- `transcribe_audio` needs an enabled transcription model and either one authorized audio attachment or an accessible `audioHash`. Without a model ID it only returns catalog status. The reference catalog has no transcription model. A realtime voice model does not satisfy this requirement.

## Version 1.0.3

Without an explicit format or file extension, Qwen Plus and Flash request WAV and ElevenLabs requests MP3. An explicit format and extension must agree. The output name follows the actual audio bytes. Qwen 3.1 TTS Flash is a catalog option only. Its voices have not been verified with paid calls. Omit speed for Flash.

The plugin waits up to 75 seconds for synthesis or transcription, then up to 20 seconds each for optional media storage and file writing. These limits stop waiting without cancelling host work.

- `GATEWAY_TIMEOUT` at `media_request` includes `elapsedMs`. The charge is unknown. Check usage and ask the user before retrying, splitting text or changing models.
- A storage timeout sets `depositError` and file writing continues. Use the saved file if successful.
- `WRITE_UNKNOWN` at `fs_write` means generation succeeded. Check the destination and any managed audio reference before taking action. A timed-out write includes `elapsedMs`.

No automatic retries or model switches. Failures carry `autoRetry: false`.

## Permissions and privacy

Speech and transcription use Cindy AI quota and send the input to the selected model through Cindy. No separate API key is needed. Generated audio is also deposited in Cindy media by default. Pass `deposit: false` to skip this copy. If a request returns `OUTCOME_UNKNOWN`, check the result before trying again to avoid a duplicate charge.

The plugin runs on demand with only `media_request` and `deposit`. It has no background service or autonomous network or file access.

## Development

Run `npm test` with Node.js 22 or later. No dependency installation is needed. Use Cindy Forge with the `plugin/` directory. Tests and repository docs stay outside the package. The community plugin ID is `ai-voice-studio-cindy-plugin`.
