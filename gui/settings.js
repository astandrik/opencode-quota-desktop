// @ts-check
const ui = require("@opencode/ui")
const q = require("./models")
const { button, caption, title, words } = require("./ui")

function settingsPage(ctx, env) {
    const Dialog = ctx.GetService("Dialog")
    const Toast = ctx.GetService("Toast")
    const System = ctx.GetService("System")
    const { state, refresh, rpc, local } = env
    let draft, rules, file
    let loading = false, saving = false, error = ""
    let sectionId = "places", target = ""
    let status = "", notices = [], diagnosing = false
    const sections = q.SECTIONS.map(s => s.id === "statusLine"
        ? { ...s, keys: [...s.keys, "statusLine.withSidebar"] } : s)
    const label = key => words(`setting.${key}`, {}, key === "statusLine.withSidebar" ? "Next to the TUI sidebar" : key)
    const sectionName = id => words(`section.${id}`)
    const value = key => draft.unset(key) ? null : draft.value(key)

    function preview() {
        state.preview = Object.fromEntries(draft.changedKeys().map(key => [key, draft.value(key)]))
        env.display()
    }

    function receive(settings) {
        if (draft && !saving && settings) draft.receive(settings)
    }

    async function load() {
        if (loading || saving || !local()) return
        loading = true
        error = ""
        refresh()
        try {
            const schema = await rpc("settingsSchema", {})
            file = schema.path
            rules = schema.rules
            const shape = q.settingsShape(rules)
            if (draft) draft.reshape(shape)
            else draft = q.createSettingsDraft({
                settings: () => rpc("settings", {}),
                saveSettings: input => rpc("saveSettings", input),
            }, shape)
            await draft.load()
            preview()
        } catch {
            error = "Cannot load Quota settings. Check the local server and retry."
        } finally {
            loading = false
            refresh()
        }
    }

    async function save() {
        if (!draft?.dirty() || saving || !local()) return
        saving = true
        error = ""
        refresh()
        try {
            await draft.save()
            env.saved(draft.saved())
            preview()
            Toast.Success("Quota settings saved")
        } catch (e) {
            error = `Check the draft before retrying. ${String(e?.message || "Save failed.").slice(0, 360)}`
        } finally {
            saving = false
            refresh()
        }
    }

    function edit(key, next) {
        if (saving || !rules[key] || rules[key].fileOnly) return
        if (next === undefined) draft.reset(key)
        else draft.set(key, next)
        preview()
    }

    async function diagnostics() {
        if (diagnosing || !local()) return
        diagnosing = true
        const id = state.id
        refresh()
        try {
            const [check, info] = await Promise.all([rpc("status", id ? { sessionID: id } : {}), rpc("noticeList", {})])
            status = check.text
            notices = info.notices
        } catch {
            status = "Setup check unavailable. Try /quota_status."
        } finally {
            diagnosing = false
            refresh()
        }
    }

    function switchControl(view, id, checked, onChange) {
        return ui.switch({ key: id, label: id, checked: Boolean(checked), disabled: saving,
            onChange: view.Handler(event => { if (!saving) onChange(event.checked === true) }) })
    }

    function setting(view, key, rule) {
        const current = value(key)
        const control = q.controlFor(key, rule, current)
        const name = label(key)
        let input
        if (control.kind === "switch") {
            input = switchControl(view, key, current, on => edit(key, on))
        } else if (control.kind === "color" || control.kind === "select") {
            const options = control.options.map((o, i) => ({
                value: String(i), label: words(o.words.key, o.words.params, String(o.value)),
            }))
            const index = control.options.findIndex(o => o.value === current)
            if (control.kind === "color" || rule.kind === "number") options.push({ value: "custom", label: "Custom…" })
            input = button(view, key, `${options[index]?.label || current || "Default"} ▾`, async () => {
                const picked = await Dialog.SelectAsync({ title: name, options, value: index < 0 ? "custom" : String(index) })
                if (picked == null) return
                if (picked !== "custom") {
                    const selected = control.options[Number(picked)]?.value
                    edit(key, selected === null && rule.kind === "number" ? undefined : selected)
                    return
                }
                const color = control.kind === "color"
                const raw = await Dialog.PromptAsync({ title: name, body: color ? "Hex color, e.g. #89b4fa" : "Milliseconds",
                    initial: color && !String(current).startsWith("#") ? "#" : String(current ?? "") })
                if (raw == null) return
                if (color && /^#[\da-f]{6}$/i.test(raw)) edit(key, raw.toLowerCase())
                else if (!color && Number.isFinite(Number(raw)) && Number(raw) > (rule.above ?? 0)) edit(key, Number(raw))
                else Toast.Error(name, "Invalid value.")
            }, { disabled: saving, variant: "neutral", maxW: 230 })
        } else if (control.kind === "number" || control.kind === "text") {
            input = button(view, key, String(current ?? "Default"), async () => {
                const raw = await Dialog.PromptAsync({ title: name, initial: String(current ?? ""),
                    body: words(`setting.${key}.description`, {}, "") })
                if (raw == null) return
                if (control.kind === "text") {
                    if (raw.length <= control.maxLength) edit(key, raw)
                    else Toast.Error(name, `Maximum length: ${control.maxLength}`)
                    return
                }
                const number = control.word && raw === control.word ? raw : q.typedNumber(control, raw)
                if (number === undefined) Toast.Error(name, "Number outside the allowed range.")
                else edit(key, number)
            }, { variant: "neutral", disabled: saving })
        } else return null
        const tuiOnly = q.TUI_ONLY.has(key) || key === "statusLine.withSidebar"
        const description = words(`setting.${key}.description`, {}, "")
        const changed = draft.changedKeys().includes(key)
        return ui.settingsRow({ id: key, key: `setting-${key}`, title: `${changed ? "• " : ""}${name}`,
            description: (tuiOnly ? "TUI only. " : "") + description }, input)
    }

    function providers(view) {
        const saved = draft.saved()
        const off = value("providers.off")
        const rows = saved.providers.map(p => {
            const found = state.snapshot?.providers.find(g => g.providerId === p.id)
            const note = found ? found.error?.code || "Connected" : "Not detected"
            return ui.settingsRow({ id: p.id, key: p.id, title: p.label, description: note },
                switchControl(view, `provider-${p.id}`, !off.includes(p.id), on => edit("providers.off", q.withTick(off, p.id, on))))
        })
        for (const p of saved.custom) {
            const target = p.request
            const hint = target ? `Sends ${target.key} to ${target.url}.${target.insecure ? " Unencrypted HTTP." : ""}` : "Local estimate."
            const note = draft.changedSinceReview(p.id) ? "Definition changed. Review again. " : ""
            rows.push(ui.settingsRow({ id: `custom-${p.id}`, key: `custom-${p.id}`, title: p.label, description: note + hint },
                switchControl(view, `switch-${p.id}`, draft.customOn(p.id), on => {
                    draft.switchCustom(p.id, on)
                    preview()
                })))
        }
        return ui.settingsList({ title: "Provider checks" }, rows)
    }

    function tree(view, surface) {
        const editor = q.surfaceEditor(surface, state.snapshot)
        const settings = state.settings
        const keys = q.editorKeys(surface, rules)
        function apply(change) {
            const next = change(settings)
            for (const [k, item] of q.changedSettings(settings, next, keys)) draft.set(k, item)
            preview()
        }
        const windowName = id => id === "lowest" ? "Lowest left" : q.WINDOWS[id]?.short || id
        function pickWindow(key, current, choices, choose) {
            return button(view, `window-${key}`, `${windowName(current)} ▾`, async () => {
                const id = await Dialog.SelectAsync({ title: "Displayed window", value: current,
                    options: choices.map(id => ({ value: id, label: windowName(id) })) })
                if (id) choose(id)
            }, { disabled: saving, variant: "neutral" })
        }
        const lines = editor.lines(settings, state.now)
        const rows = []
        if (surface === "statusLine" || surface === "collapsed") {
            const windows = settings[surface].window
            const found = new Set((state.snapshot?.providers || []).flatMap(p =>
                p.rows.filter(r => r.window && r.percentRemaining != null).map(r => r.window)))
            const choices = ["lowest", ...Object.keys(q.WINDOWS).filter(k => found.has(k))]
            rows.push(ui.row({ key: "all-windows", w: "full", align: "center" }, [
                title("All providers", { grow: 1 }),
                pickWindow("all", windows["*"] || "lowest", choices, id => {
                    const next = { ...windows }
                    if (id === "lowest") delete next["*"]
                    else next["*"] = id
                    edit(`${surface}.window`, next)
                }),
            ]))
        }
        for (const line of lines) {
            const id = line.id
            const rename = line.row && (surface === "sidebar" || surface === "toast") ? editor.rename(id) : null
            const choices = !line.row && line.window ? editor.windowChoices(id, settings) : []
            rows.push(ui.row({ key: `row-${id}`, align: "center", gap: 5, w: "full", pl: line.row ? 20 : 0 }, [
                switchControl(view, `visible-${id}`, !line.hidden, () => apply(editor.toggleHidden(id))),
                ui.text(line.label, { grow: 1, shrink: true, truncate: true, weight: line.row ? "regular" : "medium",
                    size: 13, color: line.muted ? "text-weak" : "text-base" }),
                !!line.detail && caption(line.detail, { maxW: 155, truncate: true, help: line.detail }),
                !!choices.length && pickWindow(id, line.window, choices, choice => apply(editor.pickWindow(id, choice))),
                !!rename && button(view, `rename-${id}`, "Rename", async () => {
                    const text = await Dialog.PromptAsync({ title: line.label, initial: settings[surface].names[id] || "",
                        body: "Leave empty to restore the original label." })
                    if (text != null) apply(rename.apply(text))
                }, { disabled: saving }),
                button(view, `up-${id}`, "↑", () => apply(editor.move(id, -1)), { disabled: saving, help: "Move up" }),
                button(view, `down-${id}`, "↓", () => apply(editor.move(id, 1)), { disabled: saving, help: "Move down" }),
            ]))
        }
        return ui.col({ key: "rows", w: "full", gap: 8, pad: 12, radius: 10, fill: "surface-1" }, [
            title("Providers and rows"), ...rows,
            !rows.length && caption(q.en["editor.empty"]),
        ])
    }

    function renderSection(view, section) {
        const nodes = []
        const name = section.id
        const reset = () => {
            for (const k of q.resetKeys(section, rules)) draft.reset(k)
            if (name === "providers") draft.discardSwitches()
            preview()
        }
        nodes.push(ui.row({ w: "full", align: "center", gap: 5 }, [
            title(sectionName(name), { grow: 1, size: 16 }),
            name === "toast" && button(view, "preview-toast", "Preview", env.previewToast),
            name !== "file" && name !== "opencode" && button(view, "reset-section", "Reset section", reset, { disabled: saving }),
        ]))
        if (section.preset) {
            const group = section.preset
            const selected = q.presetChoice(group, value)
            nodes.push(ui.row({ key: "presets", gap: 4, wrap: true, align: "center" }, [
                caption("Presets"),
                ...Object.entries(q.PRESET_CHOICES[group]).map(([preset, entries]) =>
                    button(view, `preset-${preset}`, preset, () => {
                        for (const [k, v] of Object.entries(entries)) if (rules[k]) draft.set(k, v)
                        preview()
                    }, { disabled: saving, pressed: preset === selected, variant: preset === selected ? "neutral" : "ghost" })),
            ]))
        }
        if (name === "providers") nodes.push(providers(view))
        const controls = q.sectionRows(section, rules).map(({ key, rule }) => setting(view, key, rule)).filter(Boolean)
        if (controls.length) nodes.push(ui.settingsList({}, controls))
        if (section.editor) nodes.push(tree(view, section.editor))
        if (name === "plugin") {
            nodes.push(ui.row({ w: "full", gap: 8, align: "center" }, [
                button(view, "diagnostics", "Check setup", diagnostics, { variant: "neutral", loading: diagnosing, disabled: diagnosing }),
                button(view, "copy-status", "Copy report", () => { System.CopyText(status); Toast.Success("Copied") }, { disabled: !status }),
            ]))
            if (status) nodes.push(ui.text(status, { w: "full", size: 12, wrap: true, mono: true, selectable: true }))
            for (const note of notices) nodes.push(caption(note.message, { key: note.id, wrap: true, selectable: true }))
            if (status && !notices.length) nodes.push(caption(q.en["plugin.noNotices"]))
        }
        if (name === "file") {
            nodes.push(caption(file, { wrap: true, selectable: true }))
            nodes.push(button(view, "copy-path", "Copy settings path", () => System.CopyText(file)))
            if (typeof file === "string" && file.endsWith("/opencode-quota/settings.jsonc")) {
                nodes.push(button(view, "reveal-file", "Show in Finder", () => System.Reveal(file)))
            }
            for (const key of q.fileOnlyKeys(rules)) nodes.push(caption(`${label(key)} · ${key}`, { wrap: true }))
        }
        if (name === "opencode") {
            nodes.push(ui.settingsRow({ id: "expand", title: "Expanded side panel", description: "Remembered by Desktop immediately." },
                switchControl(view, "expanded", env.expanded(), on => env.fold(on))))
        }
        return nodes
    }

    const entries = sections.flatMap(s => [
        { id: s.id, title: sectionName(s.id) },
        ...s.keys.filter(k => k !== "providers.off").map(key => ({ id: key, title: label(key), keywords: key })),
    ])
    function choose(id) {
        sectionId = id
        refresh()
        if (id === "plugin") task.spawn(diagnostics)
    }
    function render(view, props) {
        if (!local()) return caption("Select this machine’s server to manage Quota.")
        if (!draft?.saved() && !loading && !error) task.defer(load)
        if (props.target !== target) {
            target = props.target
            const section = sections.find(s => s.id === target || s.keys.includes(target))
            if (section) sectionId = section.id
        }
        if (!draft?.saved()) return ui.col({ gap: 12, pad: 16 }, [
            caption(error || "Reading Quota settings…"),
            !!error && button(view, "retry", "Retry", load),
        ])
        const selected = sections.find(s => s.id === sectionId)
        return view.Memo("preferences", `${state.version}:${sectionId}`, () =>
            ui.col({ w: "full", gap: 14, pb: 16 }, [
                ui.row({ gap: 8, align: "center", wrap: true, w: "full" }, [
                    caption(draft.dirty() ? `${draft.count()} unsaved · preview active` : "Changes are saved to settings.jsonc", { grow: 1 }),
                    button(view, "discard", "Discard", () => { draft.discard(); error = ""; preview() }, { disabled: saving || !draft.dirty() }),
                    button(view, "save", "Save", save, { variant: "primary", disabled: saving || !draft.dirty(), loading: saving }),
                ]),
                !!error && caption(error, { key: "error", color: "status-danger", wrap: true }),
                ui.row({ key: "sections", w: "full", wrap: true, gap: 5 }, sections.map(s =>
                    button(view, `section-${s.id}`, sectionName(s.id), () => choose(s.id),
                        { pressed: sectionId === s.id, variant: sectionId === s.id ? "neutral" : "ghost" }))),
                ui.col({ key: sectionId, gap: 12, w: "full" }, renderSection(view, selected)),
            ]))
    }
    ctx.AddSettingsPage({ id: "quota", title: "Quota", icon: "clock", entries, render })
    return { load, receive, render }
}

module.exports = { settingsPage }
