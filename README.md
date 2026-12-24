# Transcribely

Transcribely turns video and audio into timestamped transcripts using **Whisper.cpp running locally on your iPhone**.

The native iOS app does not upload your media to a transcription API. No OpenAI API key, usage-based transcription billing, or transcription server is required.

## What works in this version

- Choose a video from the iPhone Photos picker.
- Choose video or audio files through the iOS Files picker.
- Download the multilingual Whisper Base model once, then reuse it on the device.
- Transcribe audio locally with Whisper.cpp and Apple Metal acceleration.
- Detect the spoken language and return timestamped segments.
- Save transcript history locally in the app.
- Copy transcripts and export TXT or SRT files.
- Share transcript text through the iOS share sheet.

## First run and offline use

The first transcription downloads the Whisper Base model from Hugging Face (about 142 MiB). An internet connection is needed for this one-time download. The model is saved in the app's Application Support directory.

After the model has downloaded, transcription itself works offline. Videos and audio are copied into the app's temporary cache for processing and are removed after a successful transcription. Transcript history remains on the device.

Whisper Base is multilingual. It needs more memory than the Tiny model, so processing speed and the longest practical video depend on the iPhone model and available memory.

## TikTok videos

A TikTok URL is not the video or audio file. Transcribely does not scrape TikTok, bypass access controls, or download protected media from a link.

To transcribe a TikTok video, save or export a video you are allowed to use to Photos or Files, then select that local file in Transcribely. The transcription is still performed locally.

## Translation

Cloud translation has been removed. Offline translation is not included in this first local-Whisper version and is a separate future feature.

## Run the web interface

The browser preview is useful for reviewing the UI and transcript-history screens, but native Whisper inference and the iOS Photos/Files pickers work only in the installed iPhone app.

Requirements:

- Node.js 24+
- npm

~~~bash
npm install
npm run dev
~~~

Open the local Vite URL printed in the terminal. The browser preview will explain that the native Whisper engine is unavailable there.

## iOS build

The GitHub Actions workflow builds Whisper.cpp and packages it into the Capacitor iOS app.

1. Open the repository's **Actions** tab.
2. Select **Build Transcribely iOS IPA**.
3. Select **Run workflow**, or push an app change to main.
4. When the workflow succeeds, download the **Transcribely-unsigned-IPA** artifact.

The build pins Whisper.cpp to v1.7.5, compiles an iOS arm64 static framework with Metal support, and links the native Capacitor plugin. The iOS deployment target is 16.4.

The generated IPA is unsigned. It must be signed with a compatible Apple development/distribution identity and provisioning profile, or processed by a supported sideloading tool, before it can be installed on a standard iPhone.

## Project structure

- src/ — React interface and transcript history.
- src/lib/whisper.ts — TypeScript bridge to the native iOS plugin.
- native/ios/ — Swift Capacitor view controller and Whisper plugin.
- scripts/build-whisper-ios.sh — Builds the Whisper.cpp iOS framework from source.
- scripts/attach-whisper-ios.rb — Adds the local plugin and framework to the generated Xcode project.
- .github/workflows/ios-ipa.yml — Builds and packages the unsigned iOS IPA.
- backend/ — Legacy FastAPI prototype; it is not used by the current iPhone app or IPA build.

## Privacy notes

- The speech-recognition model runs locally on the iPhone.
- Media is not sent to a transcription provider.
- The model download is the only network requirement for local transcription.
- Transcript history is stored in the app's local web storage and is not synchronized to an account.
