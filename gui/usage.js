// @ts-check
const ui = require("@opencode/ui")
const q = require("./models")
const { button, select, caption, title, words } = require("./ui")

const palette = ["#638BF5", "#28AD8B", "#E0A14E", "#A37AE8", "#E46B85", "#8293AC"].map(hex => ui.hex(hex))
const PAGE = 12
const DAYS = 28
const metric = (mode, n) => mode === "cost" ? q.formatUsd(n) : q.formatTokens(n)
const swatch = i => ui.box({ w: 8, h: 8, radius: 3, fill: palette[i] })
const scopes = [["all", "All sessions"], ["session", "This session"], ["tree", "Session + subagents"]]

function usage(ctx, env) {
    const { state, rpc, refresh } = env
    const Dialog = ctx.GetService("Dialog")
    const Toast = ctx.GetService("Toast")
    /** @type {"limits" | "cost" | "tokens"} */
    let mode = "limits"
    /** @type {"all" | "session" | "tree"} */
    let scope = "all"
    /** @type {"today" | "24h" | "7d" | "30d" | "90d" | "all" | "between"} */
    let range = "7d"
    let from = "", to = ""
    let report = null, loading = false, error = "", model = ""
    /** @type {"model" | "provider" | "day"} */
    let breakdown = "model"
    let page = 0, daysBack = 0, revision = 0

    function reset() {
        revision++
        loading = false
        error = ""
        report = null
        state.filter = model = ""
        mode = "limits"
        scope = "all"
        page = daysBack = 0
    }

    async function load() {
        const query = q.usageQuery({ scope, range, from, to, sessionID: state.id })
        if (!query) return Toast.Info("Quota", scope === "all" ? "Select two valid dates." : "Open a session first.")
        const version = ++revision
        loading = true
        report = null
        error = ""
        page = daysBack = 0
        model = ""
        refresh()
        try {
            const data = await rpc("usage", query)
            if (version !== revision) return
            if (!data?.report?.totals) throw new Error("Missing usage")
            report = data.report
            if (state.filter && !report.providers.some(p => p.providerID === state.filter)) state.filter = ""
        } catch {
            if (version === revision) error = "Could not read usage. Try Refresh or check Quota diagnostics."
        } finally {
            if (version === revision) {
                loading = false
                refresh()
            }
        }
    }

    function chooseMode(next, force = false) {
        mode = next
        model = ""
        page = daysBack = 0
        if (mode === "limits") {
            revision++
            loading = false
            if (!state.snapshot?.providers.some(p => p.providerId === state.filter)) state.filter = ""
            refresh()
        } else if (force || !report) {
            task.spawn(load)
        } else {
            if (!report.providers.some(p => p.providerID === state.filter)) state.filter = ""
            refresh()
        }
    }

    async function pickRange(value) {
        if (value === "between") {
            const version = revision
            const first = await Dialog.PromptAsync({ title: "From date", initial: from, placeholder: "YYYY-MM-DD" })
            if (!first || revision !== version) return
            const last = await Dialog.PromptAsync({ title: "Through date", initial: to || first, placeholder: "YYYY-MM-DD" })
            if (!last || revision !== version) return
            if (!q.usageQuery({ range: value, scope: "all", from: first, to: last })) {
                Toast.Error("Quota", q.en["range.badDates"])
                return
            }
            from = first
            to = last
        }
        range = value
        scope = "all"
        chooseMode(mode === "limits" ? "cost" : mode, true)
    }

    function filter(id) {
        state.filter = id
        model = ""
        page = daysBack = 0
        refresh()
    }
    function filterChoices() {
        if (mode === "limits") return state.snapshot ? q.limitProviders(state.snapshot) : []
        return report ? q.usageProviders(report) : []
    }

    function header(view) {
        const choices = filterChoices()
        const selected = choices.find(([id]) => id === state.filter)
        const rangeNames = { today: "Today", "24h": "24h", "7d": "7d", "30d": "30d", "90d": "90d", all: "All time", between: "Dates…" }
        const busy = mode === "limits" ? state.loading : loading
        return [
            ui.row({ key: "tools", w: "full", align: "center", gap: 5, wrap: true }, [
                title("Quota", { size: 17 }),
                ui.spacer(),
                button(view, "provider", `${selected?.[1] || "All providers"} ▾`, async () => {
                    const version = revision
                    const choice = await Dialog.SelectAsync({
                        title: "Filter by provider", value: state.filter || "*",
                        options: [{ value: "*", label: "All providers" }, ...choices.map(([value, label]) => ({ value, label }))],
                    })
                    if (choice && version === revision) filter(choice === "*" ? "" : choice)
                }, { disabled: !choices.length || busy, maxW: 205 }),
                button(view, "refresh", "Refresh", () => mode === "limits" ? env.check() : load(),
                    { disabled: busy, loading: busy, variant: "neutral" }),
                button(view, "settings", "Settings", env.settings),
            ]),
            ui.row({ key: "filters", gap: 8, w: "full", align: "center", wrap: true }, [
                select(view, "view", [["limits", "Limits"], ["cost", "Cost"], ["tokens", "Tokens"]], mode, value => chooseMode(value)),
                ui.spacer(),
                mode !== "limits" && !!state.id && select(view, "scope", scopes, scope, value => {
                    scope = value
                    return load()
                }, loading),
            ]),
            scope === "all" && mode !== "limits" && select(view, "range", q.WINDOW_RANGES.map(id => [id, rangeNames[id]]),
                range, pickRange, loading),
            mode !== "limits" && scope === "all" && range === "between" && caption(`${from} – ${to}`),
        ]
    }

    function chart(view, data) {
        if (data.dates.length < 2) return null
        const end = Math.max(1, data.dates.length - daysBack)
        const first = Math.max(0, end - DAYS)
        const dates = data.dates.slice(first, end)
        const max = q.niceMax(q.chartMax(data))
        const columns = dates.map((date, offset) => {
            const series = data.series.map(g => ({ ...g, value: g.values[first + offset] || 0 })).filter(g => g.value > 0)
            const values = series.map(g => `${g.name} · ${metric(mode, g.value)}`)
            const sum = series.reduce((n, g) => n + g.value, 0)
            const help = [`${date} · ${metric(mode, sum)}`, ...values].join("\n")
            return ui.col({ key: date, h: 98, grow: 1, justify: "end", radius: 3,
                hover: "surface-hover", cursor: "pointer", role: "button", help, label: help,
                onPress: view.Handler(() => Dialog.AlertAsync({ title: date, body: help })) },
            series.reverse().map(g => ui.box({ key: g.providerID, w: "full", h: Math.max(1, 94 * g.value / max), fill: palette[g.color] })))
        })
        return ui.col({ key: "chart", gap: 6, w: "full", pad: 12, radius: 10, fill: "surface-1" }, [
            ui.row({ gap: 6, w: "full", align: "center" }, [
                title(mode === "cost" ? "Daily cost" : "Daily tokens", { size: 13 }),
                caption(`0 – ${metric(mode, max)}`), ui.spacer(),
                data.dates.length > DAYS && button(view, "prev-days", "‹", () => { daysBack += DAYS; refresh() }, { disabled: first === 0, help: "Earlier days" }),
                data.dates.length > DAYS && button(view, "next-days", "›", () => { daysBack -= DAYS; refresh() }, { disabled: daysBack === 0, help: "Later days" }),
            ]),
            ui.row({ w: "full", align: "end", h: 98, gap: 3 }, columns),
            ui.row({ justify: "between", w: "full" }, [caption(dates[0]), caption(dates[dates.length - 1])]),
        ])
    }

    function typeBar(byType, unit) {
        const parts = q.typeShares(byType)
        return ui.col({ key: `types-${unit}`, w: "full", gap: 8 }, [
            title(unit === "cost" ? "Cost by type" : "Tokens by type"),
            ui.row({ w: "full", h: 9, radius: 5, fill: "surface-3", clip: true },
                parts.map((p, i) => p.share > 0 && ui.box({ key: p.type, grow: p.share * 100, fill: palette[i], h: 9 }))),
            ui.row({ w: "full", gap: 12, wrap: true }, parts.map((p, i) =>
                ui.row({ key: p.type, align: "center", gap: 5, help: q.formatShare(p.share) }, [
                    swatch(i), caption(words(`usage.type.${p.type}`)),
                    ui.text(metric(unit, p.value), { size: 12, tabular: true }),
                ]))),
        ])
    }

    function cards(items) {
        return ui.row({ w: "full", gap: 7, wrap: true }, items.map(([name, value]) => ui.col({
            key: name, pad: 11, gap: 5, fill: "surface-1", radius: 9, grow: 1,
        }, [caption(name), title(value, { size: 16, tabular: true })])))
    }

    function details(view, data) {
        const m = data.model
        return [
            ui.row({ key: "model-title", gap: 8, w: "full", align: "center" }, [
                button(view, "back", "‹ Back", () => { model = ""; daysBack = 0; refresh() }, { variant: "neutral" }),
                title(data.name, { grow: 1, shrink: true, truncate: true, help: data.name }),
                caption(data.providerName),
            ]),
            caption(`${q.formatShare(data.share)} of ${mode} in this view`),
            cards([["API estimate", m.priced ? q.formatUsd(m.costUsd) : "No price"], ["Tokens", q.formatCount(m.tokens)],
                ["Cost per 1M", data.perMillionUsd == null ? "—" : q.formatUsd(data.perMillionUsd)],
                ["Cache hit", data.cache?.text || "—"]]),
            chart(view, data.chart),
            typeBar(m.costByType, "cost"), typeBar(m.tokensByType, "tokens"),
        ]
    }

    function table(view) {
        const rows = q.breakdownRows(report, mode === "cost" ? "cost" : "tokens", breakdown, state.filter || undefined)
        const pages = Math.ceil(rows.length / PAGE)
        const items = rows.slice(page * PAGE, page * PAGE + PAGE)
        const byModel = breakdown === "model"
        function row(name, cost, tokens, share, cache, key) {
            const clickable = byModel && key
            const action = clickable ? view.Handler(() => { model = key; daysBack = 0; refresh() }) : undefined
            return ui.row({ key: key || "labels", w: "full", align: "center", gap: 8, py: 6, px: 6, radius: 6,
                cursor: clickable ? "pointer" : "default", hover: clickable ? "surface-hover" : undefined, onPress: action,
                role: clickable ? "button" : "none", label: name, help: clickable ? `View ${name}` : name }, [
                ui.text(name, { size: 12, grow: 1, shrink: true, truncate: true, color: clickable ? "text-interactive" : "text-base" }),
                caption(cost, { w: 94, textAlign: "end", tabular: true, color: mode === "cost" ? "text-strong" : "text-weak" }),
                caption(tokens, { w: 74, textAlign: "end", tabular: true, color: mode === "tokens" ? "text-strong" : "text-weak" }),
                caption(share, { w: 66, textAlign: "end", tabular: true }),
                byModel && caption(cache?.text || "—", { w: 62, textAlign: "end", tabular: true, color: cache?.low ? "status-warning" : "text-weak" }),
            ])
        }
        return ui.col({ key: "breakdown", w: "full", gap: 3 }, [
            ui.row({ gap: 6, align: "center", w: "full", wrap: true }, [
                title("Breakdown"), ui.spacer(),
                select(view, "by", [["model", "Model"], ["provider", "Provider"], ["day", "Day"]], breakdown, value => {
                    breakdown = value; page = 0; refresh()
                }),
            ]),
            row(words(`usage.by.${breakdown}`), "API cost", "Tokens", "Share", { text: "Cache hit" }, ""),
            ui.divider(),
            ...items.map(r => row(r.name, r.priced ? q.formatUsd(r.costUsd) : "No price", q.formatTokens(r.tokens),
                q.formatShare(r.share), r.cache, r.key)),
            pages > 1 && ui.row({ key: "pages", align: "center", gap: 6, justify: "end", w: "full" }, [
                button(view, "prev", "Previous", () => { page--; refresh() }, { disabled: page <= 0 }),
                caption(`${page + 1} / ${pages}`),
                button(view, "next", "Next", () => { page++; refresh() }, { disabled: page + 1 >= pages }),
            ]),
        ])
    }

    function body(view) {
        if (mode === "limits") return env.limits()
        if (error || !report) return [caption(error || "Reading usage…", { wrap: true })]
        if (model) {
            const detail = q.modelDetail(report, mode, model, state.filter || undefined)
            if (detail) return details(view, detail)
        }
        const data = q.usageView(report, mode, state.filter || undefined)
        if (!data.tokens.processed && !data.requests) return [caption(q.en["usage.empty"])]
        const totals = [["Uncached input", q.formatTokens(data.tokens.uncachedInput)], ["Cached input", q.formatTokens(data.tokens.cachedInput)],
            ["Output", q.formatTokens(data.tokens.output)]]
        if (data.cacheSavingsUsd != null) totals.push(["Cache savings", q.formatUsd(data.cacheSavingsUsd)])
        return [
            ui.row({ gap: 10, align: "center", w: "full", wrap: true }, [
                title(metric(mode, data.total), { size: 24, tabular: true }),
                caption(mode === "cost" ? "API estimate" : "processed tokens"),
                ui.spacer(), caption(`${data.sessions} ${data.sessions === 1 ? "session" : "sessions"} · ${q.formatCount(data.requests)} ${data.requests === 1 ? "request" : "requests"}`),
            ]),
            ui.row({ key: "providers", w: "full", gap: 8, wrap: true }, data.providers.map(p =>
                ui.row({ key: p.providerID, align: "center", gap: 5, px: 8, py: 5, radius: 8, fill: "surface-1",
                    role: "button", cursor: "pointer", hover: "surface-hover",
                    onPress: view.Handler(() => filter(state.filter === p.providerID ? "" : p.providerID)) }, [
                    swatch(p.color), ui.text(p.name, { size: 12 }),
                    caption(`${metric(mode, mode === "cost" ? p.costUsd : p.tokens)} · ${q.formatShare(p.share)}`),
                ]))),
            chart(view, data.chart),
            cards(totals),
            typeBar(data.byType, mode),
            table(view),
            data.unpricedShare > 0 && caption(`${q.formatShare(data.unpricedShare)} of tokens have no price and add no cost.`,
                { wrap: true, color: "status-warning" }),
        ]
    }
    function open(next, provider, selectedScope) {
        scope = selectedScope || "all"
        state.filter = provider || ""
        chooseMode(next, true)
        Dialog.Open("limits")
    }
    ctx.AddDialog({
        id: "limits", title: "Quota", size: "x-large",
        render: view => view.Memo("quota-report", state.version, () =>
            ui.col({ w: "full", gap: 14, pad: 18 }, [...header(view), ...body(view)])),
    })
    return { open, reset }
}

module.exports = { usage }
