import AppKit
import CoreGraphics
import ImageIO
import WebKit
import UniformTypeIdentifiers

extension UTType {
    static let wordDocument = UTType(filenameExtension: "docx")
        ?? UTType(importedAs: "org.openxmlformats.wordprocessingml.document", conformingTo: .zip)
}

private let imageFormats = ["png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg",
                            "gif": "image/gif", "webp": "image/webp", "avif": "image/avif", "heic": "image/heic"]

func readDocumentImage(_ document: URL?, encoded: String) -> (data: Data, mime: String)? {
    guard let base = document?.deletingLastPathComponent().resolvingSymlinksInPath().standardizedFileURL,
          let raw = encoded.removingPercentEncoding, !raw.isEmpty else { return nil }
    let path = raw.removingPercentEncoding ?? raw
    guard !path.hasPrefix("/") else { return nil }
    let file = base.appendingPathComponent(path).resolvingSymlinksInPath().standardizedFileURL
    let values = try? file.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
    guard file.path.hasPrefix(base.path.hasSuffix("/") ? base.path : base.path + "/"),
          let mime = imageFormats[file.pathExtension.lowercased()],
          values?.isRegularFile == true, let size = values?.fileSize, size <= 16 * 1024 * 1024,
          let data = try? Data(contentsOf: file) else { return nil }
    return (data, mime)
}

enum DocumentExport {
    private static let directory = Bundle.main.resourceURL?.appendingPathComponent("Web", isDirectory: true)

    static func html(snapshot: Any, source: URL?, styled: Bool = true) throws -> String {
        guard let values = snapshot as? [String: Any], let title = values["title"] as? String,
              var body = values["body"] as? String, let assets = values["assets"] as? [String],
              let directory else { throw CocoaError(.fileWriteUnknown) }
        let template = try String(contentsOf: directory.appendingPathComponent("export.html"), encoding: .utf8)
        var styles = ""
        if styled {
            let theme = try String(contentsOf: directory.appendingPathComponent("export.css"), encoding: .utf8)
            var math = try String(contentsOf: directory.appendingPathComponent("katex.min.css"), encoding: .utf8)
            math = math.replacingOccurrences(of: #",url\(fonts/[\w-]+\.(woff|ttf)\)\s*format\("[a-z0-9]+"\)"#,
                                          with: "", options: .regularExpression)
            let fonts = try FileManager.default.contentsOfDirectory(at: directory.appendingPathComponent("fonts"),
                                                                includingPropertiesForKeys: nil)
            for font in fonts where font.pathExtension == "woff2" {
                let path = "url(fonts/" + font.lastPathComponent + ")"
                guard math.contains(path) else { continue }
                let base64 = try Data(contentsOf: font).base64EncodedString()
                math = math.replacingOccurrences(of: path, with: "url(data:font/woff2;base64," + base64 + ")")
            }
            styles = math + "\n" + theme
            if let appearance = values["appearanceCSS"] as? String, appearance.utf8.count < 400_000 {
                styles += "\n" + appearance.replacingOccurrences(of: "<", with: "\\3c ")
            }
        }
        for (index, asset) in assets.enumerated() {
            let marker = " src=\"mose-asset:\(index)\""
            let replacement = readDocumentImage(source, encoded: asset).map {
                " src=\"data:" + $0.mime + ";base64," + $0.data.base64EncodedString() + "\""
            } ?? ""
            body = body.replacingOccurrences(of: marker, with: replacement)
        }
        return template.components(separatedBy: "%%").map { piece in
            switch piece {
            case "MOSE_TITLE": return title
            case "MOSE_CSS": return styles
            case "MOSE_BODY": return body
            default: return piece
            }
        }.joined()
    }
}

@MainActor
final class PDFExport: NSObject, WKNavigationDelegate {
    private let page = WKWebView(frame: NSRect(x: 0, y: 0, width: 507, height: 760))
    private var loading: CheckedContinuation<Void, Error>?

    private func load(_ html: String) async throws {
        page.navigationDelegate = self
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            loading = continuation
            if page.loadHTMLString(html, baseURL: nil) == nil { finish(CocoaError(.fileReadUnknown)) }
        }
    }

    func write(_ html: String, to url: URL) async throws {
        try await load(html)
        let rawLayout = try await page.callAsyncJavaScript("""
            const main = document.querySelector('main');
            Object.assign(main.style, { margin: '0', width: '100%', maxWidth: 'none' });
            document.body.style.fontSize = '14px';
            await Promise.all([document.fonts.ready, ...Array.from(document.images, img => img.decode().catch(() => {}))]);
            const blocks = Array.from(main.querySelectorAll(':scope > *, tbody > tr, :scope > ul > li, :scope > ol > li'));
            const breaks = blocks.filter(node => !/^H[1-6]$/.test(node.previousElementSibling?.tagName || '') &&
                    !(node.tagName === 'TR' && node.parentElement.parentElement.querySelector('thead') &&
                       !node.previousElementSibling))
                .map(node => Math.floor(node.getBoundingClientRect().top + window.scrollY));
            return { height: Math.ceil(main.getBoundingClientRect().bottom + window.scrollY),
                     breaks: breaks.filter(y => y > 0).sort((a, b) => a - b) };
            """, arguments: [:], in: nil, contentWorld: .page)
        guard let layout = rawLayout as? [String: Any], let height = layout["height"] as? Double,
              let candidates = layout["breaks"] as? [Double] else { throw CocoaError(.fileReadCorruptFile) }

        var media = CGRect(x: 0, y: 0, width: 595.28, height: 841.89)
        let width = page.frame.width
        let margin: CGFloat = 42
        let limit = floor(media.height - margin * 2)
        let bytes = NSMutableData()
        guard let sink = CGDataConsumer(data: bytes as CFMutableData),
              let output = CGContext(consumer: sink, mediaBox: &media, nil) else { throw CocoaError(.fileWriteUnknown) }
        var top: CGFloat = 0
        let bottom = max(1, CGFloat(height))
        while top < bottom {
            let possible = min(top + limit, bottom)
            let end = possible < bottom ? candidates.last(where: { $0 >= top + limit * 0.55 && $0 <= possible }) ?? possible : possible
            let capture = WKPDFConfiguration()
            capture.rect = CGRect(x: 0, y: top, width: width, height: end - top)
            let slice = try await page.pdf(configuration: capture)
            guard let input = CGDataProvider(data: slice as CFData),
                  let rendered = CGPDFDocument(input)?.page(at: 1) else { throw CocoaError(.fileReadCorruptFile) }
            output.beginPDFPage(nil)
            output.saveGState()
            output.translateBy(x: (media.width - width) / 2, y: media.height - margin - (end - top))
            output.drawPDFPage(rendered)
            output.restoreGState()
            output.endPDFPage()
            top = end
        }
        output.closePDF()
        try (bytes as Data).write(to: url, options: .atomic)
    }

    func writeImage(_ html: String, format: UTType, width: Int, to url: URL) async throws {
        guard (480...1600).contains(width) else { throw CocoaError(.fileWriteUnknown) }
        page.setFrameSize(NSSize(width: width, height: 1080))
        try await load(html)
        guard let resources = Bundle.main.resourceURL else { throw CocoaError(.fileReadUnknown) }
        let prepare = try String(contentsOf: resources.appendingPathComponent("Web/export-image-layout.js"), encoding: .utf8)
        let raw = try await page.callAsyncJavaScript("return await (\(prepare))()", arguments: [:], in: nil, contentWorld: .page)
        guard let layout = raw as? [String: Int], layout["width"] == width,
              let height = layout["height"], height > 0 else { throw CocoaError(.fileReadCorruptFile) }
        guard height <= 16_000 else {
            throw NSError(domain: "MoshuExport", code: 1, userInfo: [
                NSLocalizedDescriptionKey: "图片高度超过 16,000 像素。请分段导出，或改用 PDF。"
            ])
        }
        guard let output = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                                     bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                     bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { throw CocoaError(.fileWriteUnknown) }
        output.setFillColor(gray: 1, alpha: 1)
        output.fill(CGRect(x: 0, y: 0, width: width, height: height))
        for y in stride(from: 0, to: height, by: 720) {
            let rows = min(720, height - y)
            let capture = WKPDFConfiguration()
            capture.rect = CGRect(x: 0, y: y, width: width, height: rows)
            let slice = try await page.pdf(configuration: capture)
            guard let input = CGDataProvider(data: slice as CFData),
                  let rendered = CGPDFDocument(input)?.page(at: 1) else { throw CocoaError(.fileReadCorruptFile) }
            let destination = CGRect(x: 0, y: height - y - rows, width: width, height: rows)
            output.saveGState()
            output.clip(to: destination)
            output.concatenate(rendered.getDrawingTransform(.mediaBox, rect: destination, rotate: 0, preserveAspectRatio: false))
            output.drawPDFPage(rendered)
            output.restoreGState()
        }
        let bytes = NSMutableData()
        guard let image = output.makeImage(),
              let encoder = CGImageDestinationCreateWithData(bytes as CFMutableData, format.identifier as CFString, 1, nil)
        else { throw CocoaError(.fileWriteUnknown) }
        let options: CFDictionary? = format == .jpeg ? [kCGImageDestinationLossyCompressionQuality: 0.92] as CFDictionary : nil
        CGImageDestinationAddImage(encoder, image, options)
        guard CGImageDestinationFinalize(encoder) else { throw CocoaError(.fileWriteUnknown) }
        try (bytes as Data).write(to: url, options: .atomic)
    }

    private func finish(_ error: Error? = nil) {
        guard let continuation = loading else { return }
        loading = nil
        if let error { continuation.resume(throwing: error) }
        else { continuation.resume() }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finish() }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { finish(error) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { finish(error) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { finish(CocoaError(.fileReadUnknown)) }
}
