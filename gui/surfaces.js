// @ts-check
const ui = require("@opencode/ui")
const q = require("./models")
const { button, caption, title, bar, color } = require("./ui")

function surfaces(ctx, env) {
    const { state, refresh, open, check, local } = env
    const Layout = ctx.GetService("Layout")
    const I18n = ctx.GetService("I18n")
    const Store = ctx.GetService("Store")
    const panel = Store.Value("panel", { expanded: true, width: 0 })
    const unchecked = q.en["panel.notChecked"]
    let start = 0
    let timer
    let lastLayout

    function resize() {
        const { expanded, width } = panel.Get()
        Layout.SetPanelCompact("quota", !expanded)
        if (expanded && width && !Layout.Narrow() && Layout.PanelState("quota", state.id) === "visible") {
            Layout.ResizeSide(width)
        }
    }

    function fold(expanded) {
        panel.Set({ ...panel.Get(), expanded })
        resize()
        refresh()
    }

    async function chooseWidth() {
        const id = state.id
        const current = Math.round(Layout.SideWidth())
        const choice = await ctx.GetService("Dialog").SelectAsync({
            title: "Quota panel width",
            options: [
                { label: "Use Desktop width", value: "0" },
                { label: `Remember current width · ${current} pt`, value: "current" },
                ...[340, 420, 540].map(width => ({ value: String(width), label: `${width} pt` })),
            ],
        })
        if (!choice || id !== state.id || !local()) return
        panel.Set({ ...panel.Get(), width: choice === "current" ? current : Number(choice) })
        resize()
        refresh()
    }

    function rowView(row, compact) {
        const settings = state.settings
        const exact = row.resetsAtMs ? I18n.Date(row.resetsAtMs, "monthDayTime") : ""
        const timing = [row.reset && `Resets in ${row.reset.replace(/^\//, "")}`, exact].filter(Boolean).join(" · ")
        return ui.col({ key: row.id, w: "full", gap: 5 }, [
            ui.row({ gap: 6, align: "center", w: "full" }, [
                ui.text(row.name, { size: 13, grow: 1, shrink: true, truncate: true, help: row.name, color: color(settings, "label", row) }),
                compact && !!row.reset && caption(row.shortReset || row.reset, { color: color(settings, "reset", row), help: timing }),
                ui.text(row.value, { size: 13, tabular: true, weight: "medium", color: color(settings, row.percent == null ? "value" : "percent", row) }),
            ]),
            bar(settings, row),
            (!compact && !!timing || !!row.pace) && ui.row({ gap: 7, w: "full", wrap: true }, [
                !compact && !!timing && caption(timing, { color: color(settings, "reset", row) }),
                !!row.pace && caption(row.pace.words, {
                    color: color(settings, row.pace.fast ? "warning" : "value", row), wrap: true,
                }),
            ]),
        ])
    }

    function groupView(group, compact) {
        const s = state.settings
        const current = group.current ?? state.snapshot.currentModelProviderIds?.includes(group.providerId)
        const notes = [group.account, group.checked].filter(Boolean).join(" · ")
        return ui.col({ key: group.id, w: "full", gap: 11, pad: 13, radius: 11, fill: "surface-1" }, [
            ui.row({ w: "full", align: "center", gap: 6 }, [
                title(group.name, { grow: 1, shrink: true, truncate: true, color: color(s, "provider") }),
                current && caption("Current model", { size: 11, color: "text-interactive" }),
            ]),
            !!notes && caption(notes, { color: color(s, "account"), wrap: true }),
            !!group.error && caption(group.error, { color: color(s, "error"), wrap: true }),
            !group.error && !group.rows.length && caption(unchecked),
            ...group.rows.map(row => rowView(row, compact)),
        ])
    }

    function errorNode() {
        if (state.error) return caption(state.error, { wrap: true, color: "status-warning" })
        if (!state.snapshot) return caption(state.loading ? "Checking quota…" : "Waiting for the local server.")
        return null
    }

    function limits() {
        if (!state.snapshot) return [errorNode()]
        const s = state.settings
        const snap = state.snapshot
        const display = q.displayOf(snap)
        const cards = q.limitCards(snap, display, state.now, state.filter || undefined)
        const session = q.sessionStrip(snap, s.words)
        const status = q.panelView(snap, s, state.now)
        const nodes = [errorNode()]
        if (session) nodes.push(ui.col({ w: "full", gap: 7 }, [
            title(session.tree ? "This session + subagents" : "This session"),
            ui.row({ w: "full", gap: 8 }, [
                ["Input", session.input], ["Cached", session.cached], ["Output", session.output],
            ].map(([label, text]) => ui.col({ grow: 1, gap: 4, pad: 11, radius: 9, fill: "surface-1" }, [
                caption(label), title(text, { size: 17, tabular: true }),
            ]))),
            !!status.lowCache && caption(status.lowCache, { color: "status-warning", wrap: true }),
        ]))
        if (!cards.length) nodes.push(caption(q.en["limits.none"]))
        for (const card of cards) nodes.push(groupView(card, false))
        const legend = s.colors.levelBy === "pace"
            ? "Colors follow consumption pace. The tick marks even use."
            : `Warning below ${s.colors.warningBelow}% · Low below ${s.colors.lowBelow}%`
        nodes.push(caption(legend + (s.layout.evenUse && s.colors.levelBy !== "pace" ? " · Tick: even use" : ""), { wrap: true }))
        return nodes
    }

    function renderPanel(view, props) {
        const s = state.settings
        if (!local() || state.id !== props.sessionId) return null
        const expanded = panel.Get().expanded
        return view.Memo("panel", `${state.version}:${expanded}:${props.width}:${props.compact}`, () => {
            const snap = state.snapshot
            const content = []
            if (!expanded && (props.compact || props.width < 160)) {
                const groups = snap ? q.pickedGroups(snap, s, "collapsed", state.now) : []
                return ui.col({ key: "tape", w: "full", h: "full", px: 5, py: 7, gap: 12, scrollY: true, align: "center" }, [
                    button(view, "fold", "«", () => fold(true), { help: "Expand Quota", label: "Expand Quota" }),
                    ...groups.map(g => {
                        const r = g.row
                        const value = (r?.value || "—").replace(/ (left|remaining|used)$/, "")
                        const compactName = g.title.length > 7 ? g.title.split(/[ (]/)[0].slice(0, 6) : g.title
                        const help = q.pickedText(g, unchecked, true)
                        return ui.col({ key: g.id, w: "full", gap: 4, align: "center", cursor: "pointer", role: "button", help, label: help,
                            onPress: view.Handler(() => open("limits", g.providerId)) }, [
                            caption(compactName, { size: 10, w: "full", textAlign: "center", truncate: true }),
                            ui.text(value, { size: 11, w: "full", truncate: true, textAlign: "center",
                                color: color(s, g.error ? "error" : "percent", r) }),
                            !!r && bar(s, r, 34, 4),
                            !!r?.shortReset && caption(r.shortReset, { size: 10, w: "full", textAlign: "center", truncate: true }),
                        ])
                    }),
                    button(view, "usage", "$", () => open("cost"), { label: "Usage", help: "Cost and tokens" }),
                ])
            }
            if (snap && expanded) {
                const data = q.panelView(snap, s, state.now)
                for (const group of data.groups) content.push(groupView(group, true))
                if (data.session) content.push(ui.col({ gap: 5, w: "full" }, [
                    title(s.words.sessionTokens === "tree" ? "Session + subagents" : "Session"),
                    caption(data.session, { wrap: true, color: color(s, "value") }),
                    !!data.lowCache && caption(data.lowCache, { color: color(s, "warning"), wrap: true }),
                ]))
            } else if (snap) {
                const groups = q.pickedGroups(snap, s, "collapsed", state.now)
                const counts = q.providerCounts(groups)
                content.push(caption(`${counts.providers} providers${counts.errors ? ` · ${counts.errors} errors` : ""}`))
                for (const g of groups) {
                    const row = g.row
                    content.push(ui.col({ key: g.id, gap: 6, w: "full", cursor: "pointer",
                        onPress: view.Handler(() => open("limits", g.providerId)), help: q.pickedText(g, unchecked, true) }, [
                        ui.row({ w: "full", gap: 6, align: "center" }, [
                            title(g.title, { grow: 1, shrink: true, truncate: true, size: 12, color: color(s, "provider", row) }),
                            !!row && ui.text(row.value, { size: 12, color: color(s, "percent", row) }),
                            !!row?.shortReset && caption(row.shortReset, { size: 11 }),
                        ]),
                        !!row && bar(s, row, undefined, 4),
                        !!g.error && caption(g.error, { color: "status-danger", wrap: true }),
                        !!row?.pace && caption(row.pace.words, { size: 11, wrap: true }),
                    ]))
                }
            }
            return ui.col({ key: "quota-panel", w: "full", h: "full", gap: 10, pad: 12 }, [
                ui.row({ w: "full", gap: 5, align: "center", wrap: true }, [
                    button(view, "fold", expanded ? "▾ Quota" : "▸ Quota", () => fold(!expanded),
                        { help: expanded ? "Fold panel" : "Expand panel" }),
                    ui.spacer(),
                    button(view, "width", "Width", chooseWidth),
                    button(view, "usage", "Usage", () => open("cost")),
                    button(view, "check", "Refresh", check, { loading: state.loading, disabled: state.loading }),
                ]),
                errorNode(),
                ui.col({ w: "full", grow: 1, shrink: true, scrollY: true, gap: 8 + Math.min(20, s.layout.providerGap * 3) }, [
                    ...content,
                    !!snap && !content.length && caption("No visible rows. Check the provider and row settings.", { wrap: true }),
                    !!snap?.generatedAtMs && caption("Snapshot · " + I18n.Date(snap.generatedAtMs, "time"), { size: 11 }),
                ]),
                ui.row({ gap: 4, wrap: true }, [
                    button(view, "limits", "All limits", () => open("limits")),
                    button(view, "settings", "Settings", env.settings),
                ]),
            ])
        })
    }

    function layout(groups, width, settings) {
        const detail = settings.statusLine.detail
        if (detail === "one") return { start: 0, count: 1, hiddenAfter: 0, detail }
        const widths = { full: [], bar: [], reset: [], numbers: [] }
        for (const kind of q.STRIP_DETAILS) {
            widths[kind] = groups.map(g => {
                const r = g.row
                const time = kind === "full" || kind === "reset" ? g.error || r?.reset || "" : ""
                const barWidth = kind === "bar" || kind === "full" ? 51 : 0
                const value = r ? `${r.value} ${time} ${r.pace?.words || ""}` : g.error || unchecked
                return 22 + Math.ceil(7.5 * (g.title.length + value.length)) + barWidth
            })
        }
        const limit = settings.statusLine.width * 8
        const room = limit > 0 ? Math.min(limit, width) : width
        return q.stripLayout({ widths, separator: 12 + settings.layout.separator.length * 7,
            previous: 36, next: 36, room: Math.max(100, room - 26), start, detail })
    }

    function scroll(delta) {
        start = Math.max(0, start + delta)
        refresh()
    }
    function autoScroll() {
        if (timer) task.cancel(timer)
        timer = null
        const seconds = state.settings.statusLine.autoScrollSeconds
        if (!seconds || !state.settings.statusLine.show) return
        timer = task.delay(seconds, () => {
            timer = null
            const layout = lastLayout
            if (layout && (layout.hiddenAfter || layout.start)) scroll(layout.hiddenAfter ? layout.count : -layout.start)
            autoScroll()
        })
    }

    function strip(view, props) {
        const s = state.settings
        if (!local() || !state.snapshot || !q.statusStripShows(s, {
            home: !props.sessionId, panelOnScreen: Layout.PanelState("quota", props.sessionId) === "visible",
        })) return null
        const width = props.width || 1024
        return view.Memo("bottom", `${state.version}:${width}:${start}`, () => {
            const one = s.statusLine.detail === "one"
            const groups = q.pickedGroups(state.snapshot, s, "statusLine", state.now, one ? { percent: "words" } : {})
            if (!groups.length) return null
            const page = layout(groups, width, s)
            lastLayout = page
            const detail = page.detail
            const showBar = detail === "full" || detail === "bar" || one
            const time = detail === "full" || detail === "reset" || one
            const items = []
            if (page.start) items.push(button(view, "previous", "‹", () => scroll(-page.count), { help: "Previous providers" }))
            groups.slice(page.start, page.start + page.count).forEach((group, i) => {
                const row = group.row
                if (i) items.push(caption(s.layout.separator, { key: `sep-${i}`, color: color(s, "separator") }))
                const help = q.pickedText(group, unchecked, true)
                items.push(ui.row({ key: `status-${group.id}-${i}`, align: "center", gap: 6, px: 5, py: 4, radius: 5,
                    shrink: true, role: "button", cursor: "pointer", hover: "surface-hover", label: help, help,
                    onPress: view.Handler(() => open("limits", group.providerId)) }, [
                    caption(group.title, { color: color(s, "statusName", row), weight: "medium", shrink: true, truncate: true }),
                    one && row && caption(row.name, { color: color(s, "label", row) }),
                    showBar && row && bar(s, row, one ? Math.min(168, width * 0.22) : 44, 5),
                    !!row && caption(row.value, { color: color(s, "percent", row), weight: "semibold", tabular: true }),
                    !row && !group.error && caption(unchecked),
                    !!group.error && caption(time ? group.error : "⚠", { color: color(s, "error"), truncate: true, shrink: true }),
                    !group.error && time && !!row?.reset && caption(row.reset, { color: color(s, "reset", row) }),
                    !!row?.pace && caption(row.pace.words, { color: color(s, row.pace.fast ? "warning" : "value", row), truncate: true, shrink: true }),
                ]))
            })
            if (page.hiddenAfter) items.push(button(view, "next", "›", () => scroll(page.count), { help: "More providers" }))
            return ui.row({ key: "quota-strip", w: "full", h: 30, align: "center", px: 10, gap: 4, clip: true, fill: "bg-weak" }, items)
        })
    }

    function showPanel() {
        return local() && state.settings.sidebar.show
    }
    ctx.AddPanel({
        id: "quota", title: "Quota", icon: "clock", width: panel.Get().width || 360, launcher: false, enabled: showPanel,
        list: () => showPanel() ? [{ instance: "quota", title: "Quota", pinned: true, icon: "clock" }] : [],
        onFocus: () => { task.defer(resize) },
        render: renderPanel,
    })
    ctx.AddMenuItem({ menu: "session.panel", id: "panel", title: "Quota", icon: "clock", when: showPanel,
        run: () => Layout.OpenPanel("quota", { instance: "quota" }) })
    ctx.AddCommand({ id: "panel", title: "Open Quota side tab", slash: { name: "quota-tab" }, requiresSession: true,
        enabled: showPanel, run: () => Layout.OpenPanel("quota", { instance: "quota" }) })
    const showSession = () => open("cost", "", "session")
    ctx.AddCommand({ id: "session", title: "Quota usage for this session", slash: { name: "quota-session" },
        requiresSession: true, enabled: local, run: showSession })
    ctx.AddSlot({ id: "strip", at: "window.bottom", render: strip })
    ctx.AddSlot({ id: "session", at: "session.location.menu", render: (view, props) =>
        local() && state.id && (!props.sessionId || props.sessionId === state.id)
            ? button(view, "session-cost", "Quota usage for this session", showSession) : null })
    ctx.AddTitlebarItem({
        id: "quota", run: () => open("limits"),
        show: () => {
            if (!local() || !state.settings.collapsed.show) return null
            const rows = state.snapshot ? q.pickedGroups(state.snapshot, state.settings, "collapsed", state.now) : []
            const labels = rows.map(g => q.pickedText(g, unchecked, true))
            const names = rows.slice(0, 2).map(g => `${g.title} ${g.row?.value || "—"}`)
            if (rows.length > 2) names.push(`+${rows.length - 2}`)
            return { icon: "clock", label: names.join(" · "), title: labels.join("\n") || "Show quota" }
        },
    })
    ctx.AddComposerPill({
        id: "remaining", run: () => open("limits"),
        show: props => {
            if (!local() || !state.snapshot || !q.composerPillShows(state.settings) || props.sessionId !== state.id) return null
            const pick = q.currentModelPick(state.snapshot, state.settings, state.now)
            if (!pick) return null
            return { label: q.pickedText(pick, unchecked, true), tone: q.groupTone(pick), title: "Quota for the current model" }
        },
    })
    return { limits, fold, expanded: () => panel.Get().expanded, autoScroll, reset() { start = 0; lastLayout = null } }
}

module.exports = { surfaces }
