// @ts-check
const plugin = require("@opencode/plugin")
const q = require("./models")
const { surfaces } = require("./surfaces")
const { usage } = require("./usage")
const { settingsPage } = require("./settings")

module.exports = plugin.defineWindow(ctx => {
    const Server = ctx.GetService("Server")
    const Sessions = ctx.GetService("Sessions")
    const Layout = ctx.GetService("Layout")
    const Toast = ctx.GetService("Toast")
    const System = ctx.GetService("System")
    const Notifications = ctx.GetService("Notifications")
    const changed = ctx.CreateSignal()
    const state = {
        id: "", directory: "", version: 0, now: System.Now(),
        loading: false, error: "", filter: "", preview: {},
        raw: null, snapshot: null, settings: q.surfaceSettings(undefined),
    }
    let generation = 0, pending = 0
    let preferences, report, widgets
    let disposed = false
    const local = () => !disposed && Server.IsLocal()
    function refresh() {
        if (disposed) return
        state.version++
        changed.Fire()
    }
    function display() {
        const oldInterval = state.settings.statusLine.autoScrollSeconds
        const oldShow = state.settings.statusLine.show
        state.now = System.Now()
        state.settings = q.surfaceSettings(state.raw, state.preview)
        if (state.raw) {
            const settings = { ...state.raw.settings, values: { ...state.raw.settings?.values, ...state.preview } }
            state.snapshot = { ...state.raw, settings, words: state.settings.words }
        } else state.snapshot = null
        if (oldInterval !== state.settings.statusLine.autoScrollSeconds || oldShow !== state.settings.statusLine.show) {
            widgets.autoScroll()
        }
        refresh()
    }

    async function rpc(method, input, directory = state.directory) {
        if (!local() || !Server.IsLive() || !Server.CanWrite()) throw new Error("Local Quota server unavailable.")
        const options = { server: "local", timeout: 45, ...(directory ? { directory } : {}) }
        const res = await Server.RpcAsync("slkiser.opencode-quota", method, input, options)
        const output = res.json?.output ?? res.json?.data?.output
        if (!res.ok || output == null) throw new Error(`Quota ${method} failed (${res.status || "offline"}).`)
        return output
    }

    function apply(snapshot) {
        const old = state.raw
        if (snapshot?.version !== 6 || !Array.isArray(snapshot.providers)) return false
        if (old && old.serverId === snapshot.serverId && old.sourceScope === snapshot.sourceScope &&
            old.revision > snapshot.revision) return false
        state.error = ""
        state.raw = snapshot
        if (snapshot.settings) preferences.receive(snapshot.settings)
        display()
        toasts.showResetNotices(snapshot)
        return true
    }
    function session(id) {
        if (!id) return null
        const s = Sessions.Routed()
        if (s?.id === id && local()) return s
        return Sessions.Open().find(item => item.id === id && item.serverId === "local")
    }
    async function read(reason, id = state.id) {
        if (!local() || !Server.IsLive()) return
        const s = session(id)
        if (id && !s) return
        const directory = s?.directory || state.directory
        const here = id === state.id && directory === state.directory
        if (here && pending && reason === "snapshot") return
        const at = generation
        const input = id ? { sessionID: id } : {}
        if (here) {
            pending++
            state.loading = true
            refresh()
        }
        try {
            const result = reason === "snapshot"
                ? await rpc("snapshot", input, directory)
                : await rpc("refresh", { ...input, reason }, directory)
            if (at !== generation || !local()) return
            const snap = result.snapshot
            if (!snap || (snap.sessionID && snap.sessionID !== id)) return
            if (here) {
                apply(snap)
                return state.raw
            }
            return snap
        } catch (e) {
            if (here && at === generation) state.error = `${e.message} Last known limits may be out of date.`
        } finally {
            if (here && at === generation) {
                state.loading = --pending > 0
                refresh()
            }
        }
    }

    function showToast(toast, _lines, input) {
        if (!local()) return
        const reset = toast.variant === "success"
        const description = input ? q.toastSentences(input).join("\n") : toast.message
        const title = reset ? "Quota available" : toast.variant === "error" ? "Quota checks failed" : "Quota"
        Toast.Show({ title, description, variant: reset ? "success" : toast.variant === "error" ? "error" : "default",
            duration: toast.duration / 1000 })
        if (reset) {
            const ids = (state.raw?.resetNotices || []).map(n => n.id).join("-")
            Notifications.Notify({ id: `quota.reset.${ids}`, title, body: description, sound: false })
        }
    }
    const toasts = q.createToasts({
        show: (toast, lines, input) => { showToast(toast, lines, input); return undefined },
        display: snapshot => q.surfaceSettings(snapshot || state.raw),
        terminalWidth: () => 76,
        quota: {
            snapshot: () => state.raw,
            refresh: (_reason, id) => read("turn", id),
        },
        now: () => System.Now(),
        isChildSession: id => !session(id) || Boolean(session(id)?.parentId),
        allFailKey: id => session(id)?.directory || "",
    })
    function previewToast() {
        if (!state.snapshot) return Toast.Info("No quota snapshot yet")
        const input = q.toastInput(state.snapshot, state.settings, { nowMs: state.now, width: 51 })
        const description = q.toastSentences(input).join("\n")
        Toast.Show({ title: "Quota preview", description: description || "No visible rows", duration: state.settings.toast.seconds })
    }

    function open(mode = "limits", provider = "", scope = "all") {
        if (!local()) return
        report.open(mode, provider, scope)
        if (mode === "limits") task.spawn(() => read("snapshot"))
    }
    function settings() {
        if (!local()) return
        const dialog = ctx.GetService("Dialog")
        if (dialog.IsOpen("limits")) dialog.Close()
        Layout.OpenSettings("quota")
        task.spawn(preferences.load)
    }
    const env = {
        state, rpc, local, display, refresh, open, settings, previewToast,
        check: () => read("manual"),
        limits: () => widgets.limits(),
        expanded: () => widgets.expanded(),
        fold: expanded => widgets.fold(expanded),
        saved: value => {
            if (state.raw) state.raw = { ...state.raw, settings: value, words: q.surfaceSettings({ ...state.raw, settings: value }).words }
            task.defer(() => read("snapshot"))
        },
    }
    report = usage(ctx, env)
    widgets = surfaces(ctx, env)
    preferences = settingsPage(ctx, env)

    ctx.AddCommand({ id: "open", title: "Show quota and usage", slash: { name: "quota-panel" },
        enabled: local, run: () => open() })
    ctx.AddCommand({ id: "preferences", title: "Quota settings", slash: { name: "quota-settings" }, enabled: local, run: settings })

    function route() {
        generation++
        pending = 0
        const s = Sessions.Routed()
        state.id = s?.id || ""
        state.directory = s?.directory || ""
        state.raw = null
        state.error = ""
        state.loading = false
        report.reset()
        widgets.reset()
        display()
        task.defer(() => read("snapshot"))
    }
    Sessions.RoutedChanged.Connect(route)
    Server.Connected.Connect(route)
    Server.OnEvent("credential.switched").Connect(route)
    Server.OnEvent("session.model.selected").Connect(event => {
        if ((event.data?.data || event.data)?.sessionID === state.id) task.spawn(() => read("snapshot"))
    })
    Server.OnEvent("rpc.slkiser.opencode-quota.changed", { server: "local" }).Connect(event => {
        if (!local()) return
        const snap = (event.data?.data || event.data)?.snapshot
        const directory = event.directory || event.data?.location?.directory
        if (!snap || !state.raw || (directory && state.directory && directory !== state.directory) ||
            snap.serverId !== state.raw.serverId || snap.sourceScope !== state.raw.sourceScope) return
        if (snap.sessionID === state.id || (!state.id && !snap.sessionID)) {
            apply(snap)
        } else if (directory && directory === state.directory) {
            // Folder updates carry the other conversation's model and token counts.
            const { sessionID, sessionTokens, currentModelProviderIds, currentModelRowPrefixes } = state.raw
            apply({ ...snap, sessionID, sessionTokens, currentModelProviderIds, currentModelRowPrefixes })
        }
    })
    const stop = q.listenForTurns((name, handler) => {
        const conn = Server.OnEvent(name, { server: "local" }).Connect(event => {
            const data = event.data?.data || event.data
            if (local()) handler({ data, location: { directory: event.directory } })
        })
        return () => conn.Disconnect()
    }, {
        afterTurn: (trigger, id) => {
            if (session(id)) task.spawn(() => toasts.afterTurn(trigger, id))
        },
        stepEnded: id => {
            if (session(id)) task.spawn(() => read("turn", id))
        },
    })
    function poll() {
        if (disposed) return
        state.now = System.Now()
        refresh()
        task.spawn(() => read("snapshot"))
        task.delay(60, poll)
    }
    ctx.Disposing.Connect(() => { disposed = true; stop(); toasts.cancel() })
    route()
    task.delay(60, poll)
})
