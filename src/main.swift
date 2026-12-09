import AppKit

let documentController = MoseDocumentController()
let app = NSApplication.shared
let delegate = AppDelegate()
app.setActivationPolicy(.regular)
app.delegate = delegate
_ = NSDocumentController.shared
delegate.installMenus()
app.run()
