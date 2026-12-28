import Foundation

@MainActor
final class StepQueue {
    private static let atOnce = 50

    private let server: GameServer
    private var unsent: [SheetEvent] = []
    private var fresh = false
    private var sending = false

    init(server: GameServer) {
        self.server = server
    }

    func add(_ event: SheetEvent) {
        guard event.type != "paid" else { return }
        unsent.append(event)
        fresh = true
        guard !sending else { return }
        sending = true
        Task { await send() }
    }

    private func send() async {
        while fresh {
            fresh = false
            let batch = unsent.prefix(Self.atOnce).map(\.fields)
            let status = await server.steps(batch)
            if status == 0 || status == 429 || status >= 500 { continue }
            unsent.removeFirst(batch.count)
            fresh = !unsent.isEmpty
        }
        sending = false
    }
}
