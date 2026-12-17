// @ts-check
const ui = require("@opencode/ui")
const q = require("./models")

function words(key, params = {}, fallback = key) {
    const text = q.en[key] || fallback
    return String(text).replace(/\{\{(\w+)\}\}/g, (_, name) => String(params[name] ?? ""))
}

function button(view, key, text, press, props = {}) {
    return ui.button({
        key, text, size: "small", variant: "ghost",
        onPress: view.Handler(() => { task.spawn(press) }), ...props,
    })
}

function select(view, key, options, value, choose, disabled = false) {
    return ui.row({ key, align: "center", gap: 2, pad: 3, radius: 9, fill: "surface-1", wrap: true },
        options.map(([id, title]) => button(view, `${key}-${id}`, title, () => choose(id), {
            disabled, pressed: value === id, variant: value === id ? "neutral" : "ghost",
        })))
}

function caption(text, props = {}) {
    return ui.text(text, { size: 12, color: "text-weak", ...props })
}

function title(text, props = {}) {
    return ui.text(text, { size: 14, weight: "semibold", color: "text-strong", ...props })
}

const colors = {
    text: "text-base", muted: "text-weak", accent: "accent", blue: "status-info",
    green: "status-success", yellow: "status-warning", red: "status-danger",
}

/** @returns {Color} */
function color(settings, role, row = undefined) {
    let name = settings.colors[role] ?? q.ROLE_THEME[role]
    if (name === "bar") {
        const level = row?.level || "value"
        name = settings.colors[level] ?? q.ROLE_THEME[level]
    }
    if (typeof name === "string" && /^#[\da-f]{6}$/i.test(name)) return ui.hex(name)
    return colors[name] || "text-base"
}

// Relative segments keep the even-use tick on the same scale as the fill as a panel resizes.
function bar(settings, row, width = undefined, height = 6) {
    if (row.percent == null || settings.layout.bar === "none") return null
    const { fill, even } = q.barPositions(settings.words, row)
    const level = color(settings, row.level || "good", row)
    const rest = color(settings, "empty")
    const empty = settings.colors.empty == null ? "surface-3" : rest
    const point = Math.max(0, Math.min(100, fill))
    const tick = settings.layout.evenUse && even != null ? Math.max(0, Math.min(99, even)) : null
    const nodes = []
    let pos = 0
    function segment(end, ink) {
        if (end > pos) nodes.push(ui.box({ grow: end - pos, h: height, fill: ink }))
        pos = Math.max(pos, end)
    }
    if (tick != null) {
        if (point < tick) segment(point, level)
        segment(tick, point < tick ? empty : level)
        nodes.push(ui.box({ w: 2, h: height, fill: "text-strong" }))
    }
    segment(point, level)
    segment(100, empty)
    return ui.row({ w: width || "full", h: height, clip: true, radius: height / 2,
        help: tick == null ? row.value : `${row.value} · Even use: ${Math.round(even)}%` }, nodes)
}

module.exports = { button, select, caption, title, words, bar, color }
