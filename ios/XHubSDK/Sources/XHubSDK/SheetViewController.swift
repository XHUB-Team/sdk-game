import SafariServices
import UIKit
import WebKit

/// Панель оплаты поверх игры: прозрачный WKWebView с той же страницей sheet.html и мостом v1. Платёжная страница
/// открывается в SFSafariViewController: там сохранённые карты игрока, в WKWebView их нет.
final class SheetViewController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate, SFSafariViewControllerDelegate {
    private static let handler = "xhub"
    /// Страница панели говорит с приложением через window.XHubHost, тем же именем, что на Android.
    private static var host: String {
        // Как на Android, панель берёт язык телефона: сам WKWebView называет язык локализации приложения.
        let language = Locale.preferredLanguages.first?.hasPrefix("ru") == true ? "ru" : "en"
        return "window.XHubHost={post:function(json){window.webkit.messageHandlers.xhub.postMessage(json)}};"
            + "Object.defineProperty(navigator,'language',{get:function(){return '\(language)'}})"
    }

    /// Страница панели: в пакете SPM это его ресурс, в игре на Unity это XHubSDK.bundle из UPM.
    private static var page: URL? {
#if SWIFT_PACKAGE
        Bundle.module.url(forResource: "sheet", withExtension: "html")
#else
        // Unity кладёт .bundle из Plugins/iOS в приложение или в UnityFramework.
        [Bundle.main, Bundle(for: SheetViewController.self)]
            .lazy.compactMap { $0.url(forResource: "XHubSDK", withExtension: "bundle") }
            .first?.appendingPathComponent("sheet.html")
#endif
    }

    private let purchase: Purchase
    private var web: WKWebView?
    private var safari: SFSafariViewController?
    private var watch: Task<Void, Never>?
    private var lastAsked = Date.distantPast
    /// Приложение банка ещё открывается.
    private var launching = false
    private var ready = false
    private var finished = false

    init(purchase: Purchase) {
        self.purchase = purchase
        super.init(nibName: nil, bundle: nil)
        // Игра остаётся видна под панелью.
        modalPresentationStyle = .overFullScreen
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .clear
        let configuration = WKWebViewConfiguration()
        configuration.userContentController.addUserScript(WKUserScript(source: Self.host, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        configuration.userContentController.add(self, name: Self.handler)
        let web = WKWebView(frame: view.bounds, configuration: configuration)
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        web.scrollView.isScrollEnabled = false
        // Нижний отступ телефона считает сама страница: env(safe-area-inset-bottom).
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.navigationDelegate = self
        view.addSubview(web)
        self.web = web
        if let page = Self.page {
            web.loadFileURL(page, allowingReadAccessTo: page)
        } else {
            // Во время показа экрана закрывать его нельзя, поэтому отказ на следующем шаге.
            Task { finish(.failed("SHEET_NOT_LOADED")) }
        }
        NotificationCenter.default.addObserver(self, selector: #selector(appActive), name: UIApplication.didBecomeActiveNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardMoved), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
    }

    /// Ищут банк: панель встаёт над клавиатурой, иначе она закрывает низ списка.
    @objc private func keyboardMoved(_ note: Notification) {
        guard let end = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return }
        // Убранную клавиатуру система иногда называет пустым прямоугольником: тогда панель на весь экран.
        let top = end.isEmpty ? view.bounds.height : view.convert(end, from: nil).minY
        web?.frame.size.height = min(view.bounds.height, top)
    }

    /// Жест «назад» экранного диктора: панель шагает назад или закрывается сама.
    override func accessibilityPerformEscape() -> Bool {
        if ready { deliver(Bridge.message("back")) } else { finish(nil) }
        return true
    }

    /// Панель снова на экране после страницы оплаты.
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        resume()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        // Панель убрал кто-то другой: покупка всё равно отвечает.
        if isBeingDismissed { finish(nil) }
    }

    /// Игрок вернулся из приложения банка или из Safari.
    @objc private func appActive() {
        lastAsked = .distantPast
        resume()
    }

    /// Ссылка возврата со страницы оплаты: страница больше не нужна, исход панель спрашивает у сервера игры.
    func returned() {
        lastAsked = .distantPast
        closeSafari()
    }

    /// Спросить заказ сейчас. Дальше частоту держит панель: раз в секунду, потом реже (src/web/flow.ts, resume).
    private func resume() {
        guard ready, !finished, purchase.pageURL != nil else { return }
        deliver(Bridge.message("resume"))
    }

    private func deliver(_ message: String) {
        web?.evaluateJavaScript("window.XHubSheet.deliver(\(message))", completionHandler: nil)
    }

    func finish(_ sheet: SheetResult?) {
        guard !finished else { return }
        finished = true
        watch?.cancel()
        safari = nil
        web?.configuration.userContentController.removeScriptMessageHandler(forName: Self.handler)
        if XHubPay.current === self { XHubPay.current = nil }
        let result = purchase.result(sheet)
        let completion = purchase.completion
        if let presenter = presentingViewController, !isBeingDismissed {
            presenter.dismiss(animated: false) { completion(result) }
        } else {
            completion(result)
        }
    }

    // MARK: - Мост с панелью

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard !finished, let json = message.body as? String, let parsed = Bridge.parse(json) else { return }
        switch parsed {
        case let .request(id, action, body):
            Task {
                let reply = await ask(action, body)
                deliver(Bridge.reply(id, reply))
                closeSafariIfOver()
            }
        case let .openURL(url):
            openPage(url)
        case let .event(event, step):
            purchase.steps.add(event)
            XHubPay.events?(event)
            if let step, StepBeacon.allowed(step) { StepBeacon.send(step) }
        case let .closed(result):
            finish(result)
        }
    }

    private func ask(_ action: String, _ body: [String: String]) async -> GameServer.Reply {
        if action == "get" { lastAsked = Date() }
        var reply = await purchase.server.request(action, body)
        if reply.ok, let order = reply.body {
            purchase.saw(action, order)
            // Страницу сервер отдаёт на pay; панель, продолжающая заказ, знает её только из ответа.
            if let url = purchase.pageURL, Links.isPayment(url), order["paymentUrl"] == nil { reply.body?["paymentUrl"] = url }
        }
        return reply
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
        // Кроме своей страницы из пакета, панель никуда не ходит.
        !ready && navigationAction.request.url?.isFileURL == true ? .allow : .cancel
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard !ready, !finished else { return }
        ready = true
        let open = Bridge.open(productId: purchase.productId, display: purchase.display, orderId: purchase.orderId)
        webView.evaluateJavaScript("window.XHubSheet?(window.XHubSheet.deliver(\(open)),1):0") { [weak self] answer, _ in
            if answer as? Int != 1 { self?.finish(.failed("SHEET_NOT_LOADED")) }
        }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        finish(.failed("WEBVIEW_GONE"))
    }

    // MARK: - Страница оплаты

    private func openPage(_ url: String) {
        // Второе нажатие, пока приложение банка открывается, второй не заводит.
        guard !launching else { return }
        if Links.isBankApp(url) {
            openBankApp(url)
            return
        }
        guard Links.isPayment(url), let address = PaymentPage.address(url) else {
            finish(.failed("BAD_PAYMENT_URL"))
            return
        }
        purchase.pageURL = url
        guard Links.isBank(url) else {
            showSafari(address)
            return
        }
        // Ссылка СБП: приложение банка, а без него та же страница в Safari.
        launching = true
        UIApplication.shared.open(address, options: [.universalLinksOnly: true]) { [weak self] opened in
            self?.launching = false
            if !opened { self?.showSafari(address) }
        }
    }

    /// Банк, выбранный в панели. Приложения нет: панель снова покажет банки, платёж тот же.
    private func openBankApp(_ url: String) {
        guard let address = URL(string: url) else { return }
        launching = true
        UIApplication.shared.open(address) { [weak self] opened in
            guard let self, !self.finished else { return }
            self.launching = false
            if opened {
                self.purchase.pageURL = url
            } else {
                self.deliver(Bridge.message("open_failed"))
            }
        }
    }

    private func showSafari(_ address: URL) {
        guard !finished, safari == nil else { return }
        let page = SFSafariViewController(url: address)
        page.delegate = self
        safari = page
        present(page, animated: true)
        watchPayment()
    }

    private func closeSafari() {
        watch?.cancel()
        safari = nil
        // dismiss без показанного экрана убрал бы саму панель.
        guard presentedViewController != nil else {
            resume()
            return
        }
        dismiss(animated: true) { [weak self] in self?.resume() }
    }

    private func closeSafariIfOver() {
        // Пока страница выезжает, закрыть её нельзя: спросим ещё раз на следующем опросе.
        if purchase.isOver, let page = safari, !page.isBeingPresented { closeSafari() }
    }

    /// Панель под Safari может оказаться снятой с экрана, и тогда сама заказ не спрашивает (src/web/flow.ts, isVisible).
    /// Поэтому пока открыт Safari, спрашивает и приложение, с той же частотой (раз в 2 с, после двух минут раз в 5 с),
    /// и только если панель молчит.
    private func watchPayment() {
        watch?.cancel()
        let opened = Date()
        watch = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 500_000_000)
                guard !Task.isCancelled, let self, !self.finished, let orderId = self.purchase.orderId else { return }
                let pace: TimeInterval = Date().timeIntervalSince(opened) < 120 ? 2 : 5
                if !self.purchase.isOver {
                    guard Date().timeIntervalSince(self.lastAsked) >= pace else { continue }
                    _ = await self.ask("get", ["orderId": orderId])
                }
                if !Task.isCancelled { self.closeSafariIfOver() }
            }
        }
    }

    /// «Готово»: игрок вернулся на панель ожидания.
    func safariViewControllerDidFinish(_ controller: SFSafariViewController) {
        watch?.cancel()
        safari = nil
        resume()
    }
}
