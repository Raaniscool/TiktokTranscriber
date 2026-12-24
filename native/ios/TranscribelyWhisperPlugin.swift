import AVFoundation
import AudioToolbox
import Capacitor
import CoreMedia
import PhotosUI
import UniformTypeIdentifiers
import UIKit
import whisper

@objc(TranscribelyWhisperPlugin)
public final class TranscribelyWhisperPlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate, PHPickerViewControllerDelegate {
    public let identifier = "TranscribelyWhisperPlugin"
    public let jsName = "TranscribelyWhisper"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getModelStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "downloadModel", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pickMedia", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeMedia", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "transcribe", returnType: CAPPluginReturnPromise)
    ]

    private let modelName = "base"
    private let modelURL = URL(string: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin")!
    private var pendingPickerCall: CAPPluginCall?

    private enum LocalWhisperError: LocalizedError {
        case missingAudio
        case couldNotReadAudio
        case couldNotLoadModel
        case transcriptionFailed
        case emptyTranscript
        case invalidMediaPath

        var errorDescription: String? {
            switch self {
            case .missingAudio: return "No audio track was found in this file."
            case .couldNotReadAudio: return "The audio could not be decoded on this iPhone."
            case .couldNotLoadModel: return "The on-device Whisper model could not be loaded. Try downloading it again."
            case .transcriptionFailed: return "Whisper could not transcribe this audio. Try another file."
            case .emptyTranscript: return "No speech was detected in this file."
            case .invalidMediaPath: return "The selected media file is no longer available. Please choose it again."
            }
        }
    }

    @objc public func getModelStatus(_ call: CAPPluginCall) {
        do {
            let url = try modelFileURL()
            let attributes = try? FileManager.default.attributesOfItem(atPath: url.path)
            let size = (attributes?[.size] as? NSNumber)?.intValue ?? 0
            call.resolve([
                "ready": size > 50_000_000,
                "model": modelName,
                "sizeBytes": size
            ])
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc public func downloadModel(_ call: CAPPluginCall) {
        do {
            let destination = try modelFileURL()
            if let attributes = try? FileManager.default.attributesOfItem(atPath: destination.path),
               let size = attributes[.size] as? NSNumber,
               size.intValue > 50_000_000 {
                call.resolve(["ready": true, "model": modelName, "sizeBytes": size.intValue])
                return
            }

            try FileManager.default.createDirectory(
                at: destination.deletingLastPathComponent(),
                withIntermediateDirectories: true
            )
            notifyListeners("modelDownloadProgress", data: ["progress": 0])
            URLSession.shared.downloadTask(with: modelURL) { [weak self] temporaryURL, response, error in
                guard let self else {
                    call.reject("The model download was interrupted.")
                    return
                }
                if let error {
                    DispatchQueue.main.async { call.reject("Model download failed: \(error.localizedDescription)") }
                    return
                }
                guard let temporaryURL,
                      let httpResponse = response as? HTTPURLResponse,
                      (200...299).contains(httpResponse.statusCode) else {
                    DispatchQueue.main.async { call.reject("The model download did not complete successfully. Check your connection and try again.") }
                    return
                }

                do {
                    let size = (try FileManager.default.attributesOfItem(atPath: temporaryURL.path)[.size] as? NSNumber)?.intValue ?? 0
                    guard size > 50_000_000 else {
                        throw LocalWhisperError.couldNotLoadModel
                    }
                    if FileManager.default.fileExists(atPath: destination.path) {
                        try FileManager.default.removeItem(at: destination)
                    }
                    try FileManager.default.moveItem(at: temporaryURL, to: destination)
                    DispatchQueue.main.async {
                        self.notifyListeners("modelDownloadProgress", data: ["progress": 100])
                        call.resolve(["ready": true, "model": self.modelName, "sizeBytes": size])
                    }
                } catch {
                    DispatchQueue.main.async { call.reject("Couldn't save the downloaded model: \(error.localizedDescription)") }
                }
            }.resume()
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc public func pickMedia(_ call: CAPPluginCall) {
        guard pendingPickerCall == nil else {
            call.reject("A media picker is already open.")
            return
        }
        pendingPickerCall = call
        let source = call.getString("source") ?? "files"
        DispatchQueue.main.async {
            guard let presenter = self.bridge?.viewController else {
                self.pendingPickerCall = nil
                call.reject("The app could not open the media picker.")
                return
            }

            if source == "photos" {
                var configuration = PHPickerConfiguration()
                configuration.filter = .videos
                configuration.selectionLimit = 1
                configuration.preferredAssetRepresentationMode = .current
                let picker = PHPickerViewController(configuration: configuration)
                picker.delegate = self
                presenter.present(picker, animated: true)
            } else {
                let picker = UIDocumentPickerViewController(
                    forOpeningContentTypes: [.movie, .audio],
                    asCopy: true
                )
                picker.delegate = self
                picker.allowsMultipleSelection = false
                presenter.present(picker, animated: true)
            }
        }
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        let call = pendingPickerCall
        pendingPickerCall = nil
        call?.reject("Media selection was cancelled.", "PICKER_CANCELLED")
    }

    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let call = pendingPickerCall else { return }
        pendingPickerCall = nil
        guard let url = urls.first else {
            call.reject("No file was selected.")
            return
        }
        do {
            call.resolve(try importMedia(from: url))
        } catch {
            call.reject("Couldn't import that file: \(error.localizedDescription)")
        }
    }

    public func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let call = pendingPickerCall else { return }
        guard let provider = results.first?.itemProvider else {
            pendingPickerCall = nil
            call.reject("Media selection was cancelled.", "PICKER_CANCELLED")
            return
        }
        guard provider.hasItemConformingToTypeIdentifier(UTType.movie.identifier) else {
            pendingPickerCall = nil
            call.reject("Choose a video from Photos.")
            return
        }

        provider.loadFileRepresentation(forTypeIdentifier: UTType.movie.identifier) { [weak self] url, error in
            guard let self else {
                call.reject("The selected video could not be imported.")
                return
            }
            do {
                if let error { throw error }
                guard let url else { throw LocalWhisperError.invalidMediaPath }
                let payload = try self.importMedia(from: url)
                DispatchQueue.main.async {
                    self.pendingPickerCall = nil
                    call.resolve(payload)
                }
            } catch {
                DispatchQueue.main.async {
                    self.pendingPickerCall = nil
                    call.reject("Couldn't import that video: \(error.localizedDescription)")
                }
            }
        }
    }

    @objc public func removeMedia(_ call: CAPPluginCall) {
        guard let path = call.getString("filePath") else {
            call.resolve()
            return
        }
        do {
            let url = URL(fileURLWithPath: path).standardizedFileURL
            let directory = try incomingDirectory().standardizedFileURL.path + "/"
            guard url.path.hasPrefix(directory) else {
                throw LocalWhisperError.invalidMediaPath
            }
            if FileManager.default.fileExists(atPath: url.path) {
                try FileManager.default.removeItem(at: url)
            }
            call.resolve()
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc public func transcribe(_ call: CAPPluginCall) {
        guard let path = call.getString("filePath") else {
            call.reject("Choose a video or audio file first.")
            return
        }
        let fileURL = URL(fileURLWithPath: path).standardizedFileURL
        do {
            let directory = try incomingDirectory().standardizedFileURL.path + "/"
            guard fileURL.path.hasPrefix(directory),
                  FileManager.default.fileExists(atPath: fileURL.path) else {
                throw LocalWhisperError.invalidMediaPath
            }
            let modelURL = try modelFileURL()
            guard FileManager.default.fileExists(atPath: modelURL.path) else {
                call.reject("The Whisper Base model is not downloaded yet.")
                return
            }
        } catch {
            call.reject(error.localizedDescription)
            return
        }

        notifyListeners("transcriptionProgress", data: ["progress": 10])
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                let result = try self.performTranscription(fileURL: fileURL)
                try? FileManager.default.removeItem(at: fileURL)
                DispatchQueue.main.async {
                    self.notifyListeners("transcriptionProgress", data: ["progress": 100])
                    call.resolve(result)
                }
            } catch {
                DispatchQueue.main.async { call.reject(error.localizedDescription) }
            }
        }
    }

    private func modelFileURL() throws -> URL {
        let root = try FileManager.default.url(
            for: .applicationSupportDirectory,
            in: .userDomainMask,
            appropriateFor: nil,
            create: true
        )
        return root.appendingPathComponent("Transcribely/Models/ggml-base.bin")
    }

    private func incomingDirectory() throws -> URL {
        let root = try FileManager.default.url(
            for: .cachesDirectory,
            in: .userDomainMask,
            appropriateFor: nil,
            create: true
        )
        let directory = root.appendingPathComponent("TranscribelyIncoming", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        return directory
    }

    private func importMedia(from sourceURL: URL) throws -> [String: Any] {
        let directory = try incomingDirectory()
        let ext = sourceURL.pathExtension.isEmpty ? "media" : sourceURL.pathExtension
        let destination = directory.appendingPathComponent(UUID().uuidString).appendingPathExtension(ext)
        let needsScope = sourceURL.startAccessingSecurityScopedResource()
        defer {
            if needsScope { sourceURL.stopAccessingSecurityScopedResource() }
        }
        try FileManager.default.copyItem(at: sourceURL, to: destination)
        let size = (try FileManager.default.attributesOfItem(atPath: destination.path)[.size] as? NSNumber)?.intValue ?? 0
        guard size > 0 else {
            try? FileManager.default.removeItem(at: destination)
            throw LocalWhisperError.invalidMediaPath
        }
        return [
            "filePath": destination.path,
            "fileName": sourceURL.lastPathComponent,
            "sizeBytes": size
        ]
    }

    private func performTranscription(fileURL: URL) throws -> [String: Any] {
        let samples = try readAudioSamples(from: fileURL)
        guard !samples.isEmpty else { throw LocalWhisperError.missingAudio }
        let modelURL = try modelFileURL()
        var contextParams = whisper_context_default_params()
#if targetEnvironment(simulator)
        contextParams.use_gpu = false
#else
        contextParams.flash_attn = true
#endif
        guard let context = whisper_init_from_file_with_params(modelURL.path, contextParams) else {
            throw LocalWhisperError.couldNotLoadModel
        }
        defer { whisper_free(context) }

        var params = whisper_full_default_params(WHISPER_SAMPLING_GREEDY)
        params.print_realtime = false
        params.print_progress = false
        params.print_timestamps = false
        params.print_special = false
        params.translate = false
        params.language = nil
        params.n_threads = Int32(max(1, min(6, ProcessInfo.processInfo.processorCount - 2)))
        params.offset_ms = 0
        params.no_context = true
        params.single_segment = false

        notifyListeners("transcriptionProgress", data: ["progress": 35])
        let status = samples.withUnsafeBufferPointer { buffer -> Int32 in
            guard let baseAddress = buffer.baseAddress else { return -1 }
            return whisper_full(context, params, baseAddress, Int32(buffer.count))
        }
        guard status == 0 else { throw LocalWhisperError.transcriptionFailed }

        let count = Int(whisper_full_n_segments(context))
        var segments: [[String: Any]] = []
        var transcriptParts: [String] = []
        var duration = 0.0
        if count > 0 {
            for index in 0..<count {
                let start = max(0, Double(whisper_full_get_segment_t0(context, Int32(index))) / 100.0)
                let end = max(start, Double(whisper_full_get_segment_t1(context, Int32(index))) / 100.0)
                let textPointer = whisper_full_get_segment_text(context, Int32(index))
                let text = textPointer.map { String(cString: $0).trimmingCharacters(in: .whitespacesAndNewlines) } ?? ""
                if !text.isEmpty {
                    segments.append(["start": start, "end": end, "text": text])
                    transcriptParts.append(text)
                    duration = max(duration, end)
                }
            }
        }
        let transcript = transcriptParts.joined(separator: " ").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !transcript.isEmpty else { throw LocalWhisperError.emptyTranscript }

        let languageID = whisper_full_lang_id(context)
        let language = whisper_lang_str(languageID).map { String(cString: $0) }
        let title = fileURL.deletingPathExtension().lastPathComponent
        let createdAt = ISO8601DateFormatter().string(from: Date())
        notifyListeners("transcriptionProgress", data: ["progress": 90])
        return [
            "id": UUID().uuidString,
            "title": title.isEmpty ? "Untitled video" : title,
            "createdAt": createdAt,
            "language": language as Any? ?? NSNull(),
            "duration": duration,
            "text": transcript,
            "segments": segments,
            "source": "upload"
        ]
    }

    private func readAudioSamples(from fileURL: URL) throws -> [Float] {
        let asset = AVURLAsset(url: fileURL)
        guard let track = asset.tracks(withMediaType: .audio).first else {
            throw LocalWhisperError.missingAudio
        }
        let reader = try AVAssetReader(asset: asset)
        let settings: [String: Any] = [
            AVFormatIDKey: kAudioFormatLinearPCM,
            AVSampleRateKey: 16_000,
            AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 32,
            AVLinearPCMIsFloatKey: true,
            AVLinearPCMIsBigEndianKey: false,
            AVLinearPCMIsNonInterleaved: false
        ]
        let output = AVAssetReaderTrackOutput(track: track, outputSettings: settings)
        output.alwaysCopiesSampleData = false
        guard reader.canAdd(output) else { throw LocalWhisperError.couldNotReadAudio }
        reader.add(output)
        guard reader.startReading() else { throw reader.error ?? LocalWhisperError.couldNotReadAudio }

        var samples: [Float] = []
        while let sampleBuffer = output.copyNextSampleBuffer() {
            defer { CMSampleBufferInvalidate(sampleBuffer) }
            guard let blockBuffer = CMSampleBufferGetDataBuffer(sampleBuffer) else { continue }
            let byteCount = CMBlockBufferGetDataLength(blockBuffer)
            guard byteCount > 0, byteCount % MemoryLayout<Float>.size == 0 else { continue }
            var bytes = [UInt8](repeating: 0, count: byteCount)
            let copyStatus = bytes.withUnsafeMutableBytes { destination -> OSStatus in
                guard let baseAddress = destination.baseAddress else { return -1 }
                return CMBlockBufferCopyDataBytes(
                    blockBuffer,
                    atOffset: 0,
                    dataLength: byteCount,
                    destination: baseAddress
                )
            }
            guard copyStatus == kCMBlockBufferNoErr else {
                throw LocalWhisperError.couldNotReadAudio
            }
            let floats = bytes.withUnsafeBytes { rawBuffer in
                Array(rawBuffer.bindMemory(to: Float.self))
            }
            samples.append(contentsOf: floats)
        }
        guard reader.status == .completed else {
            throw reader.error ?? LocalWhisperError.couldNotReadAudio
        }
        return samples
    }
}
