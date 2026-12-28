// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "XHubSDK",
    // Высоту панели считает CSS round(), проверенная граница панели: iOS 16.4.
    platforms: [.iOS("16.4")],
    products: [.library(name: "XHubSDK", targets: ["XHubSDK"])],
    targets: [
        // sheet.html собирается из src/web: node android/xhub-sdk/sheet/build.mjs <этот путь>.
        .target(name: "XHubSDK", resources: [.copy("Resources/sheet.html")]),
        .testTarget(name: "XHubSDKTests", dependencies: ["XHubSDK"]),
    ]
)
