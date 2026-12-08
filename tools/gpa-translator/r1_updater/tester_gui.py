"""Graphical review and selective application of GPA rules."""
from collections import defaultdict
from datetime import datetime
import json
from pathlib import Path
import sys
import tkinter as tk
import tkinter.font
from tkinter import filedialog, messagebox, ttk
import xml.etree.ElementTree as ET
import zipfile

if __name__ == "__main__" and not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from gpa_translator.translate import read_archive
from r1_updater.project import field
from r1_updater.rule_config import DEFAULT_RULES, GROUPS, DP_FIELDS, load_rules
from r1_updater.tester import check_output_folder, checked_repair, process, project_sources

ERRORS = (ValueError, KeyError, OSError, RuntimeError, ET.ParseError, zipfile.BadZipFile)
LABELS = {"AC": "Klime", "FH": "Podno grijanje", "E1": "Vrata E1", "Notifications": "Obavijesti",
          "G1": "G1", "Datapoints": "Datapoints"}
SAVE_TEXT = "Spremi odabrane izmjene…"
FONT = "Segoe UI"
# Petrol band over a cool paper surface; teal marks actions, copper marks the band's edge.
BAND, BAND_HOVER, INK, MUTED = "#173847", "#24505f", "#1b2830", "#5d6d78"
SURFACE, CARD, LINE, PALE = "#f2f4f3", "#ffffff", "#d3dbdd", "#e4eeee"
ACCENT, ACCENT_HOVER, COPPER, DANGER = "#0e7480", "#0a5c66", "#c07a3c", "#b42318"


def enable_native_dpi():
    if sys.platform == "win32":
        import ctypes

        user32 = ctypes.windll.user32
        # Set the GUI thread's context before Tk creates any windows.
        per_monitor = getattr(user32, "SetThreadDpiAwarenessContext", None)
        if per_monitor is not None:
            per_monitor.argtypes = [ctypes.c_void_p]
            per_monitor.restype = ctypes.c_void_p
            if per_monitor(-4):  # DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2
                return
        user32.SetProcessDPIAware()


def apply_style(root, row_height):
    style = ttk.Style(root)
    style.theme_use("clam")  # the only built-in theme that honours custom colours
    for name in ("TkDefaultFont", "TkTextFont", "TkMenuFont", "TkHeadingFont"):
        tk.font.nametofont(name).configure(family=FONT, size=10)
    root.configure(background=SURFACE)
    root.option_add("*TCombobox*Listbox.font", (FONT, 10))
    root.option_add("*TCombobox*Listbox.selectBackground", ACCENT)
    style.configure(".", background=SURFACE, foreground=INK, bordercolor=LINE, lightcolor=CARD,
                    darkcolor=LINE, focuscolor=ACCENT, troughcolor=SURFACE)
    style.configure("Band.TFrame", background=BAND)
    style.configure("Rule.TFrame", background=COPPER)
    style.configure("Card.TFrame", background=LINE)
    style.configure("BandTitle.TLabel", background=BAND, foreground="#ffffff", font=(FONT, 18, "bold"))
    style.configure("BandNote.TLabel", background=BAND, foreground="#b9cdd3")
    style.configure("Field.TLabel", foreground=INK, font=(FONT, 10, "bold"))
    style.configure("Path.TLabel", foreground=MUTED)
    style.configure("Muted.TLabel", foreground=MUTED)
    style.configure("TButton", background=CARD, padding=(12, 5), relief="flat")
    style.map("TButton", background=[("disabled", SURFACE), ("active", PALE)],
              foreground=[("disabled", "#9aa7ae")], bordercolor=[("focus", ACCENT)])
    style.configure("Primary.TButton", background=ACCENT, foreground="#ffffff", bordercolor=ACCENT,
                    lightcolor=ACCENT, darkcolor=ACCENT, font=(FONT, 10, "bold"), padding=(16, 6))
    style.map("Primary.TButton", background=[("disabled", "#b8c9cc"), ("active", ACCENT_HOVER)],
              bordercolor=[("disabled", "#b8c9cc"), ("focus", INK)],
              lightcolor=[("disabled", "#b8c9cc"), ("active", ACCENT_HOVER)],
              darkcolor=[("disabled", "#b8c9cc"), ("active", ACCENT_HOVER)],
              foreground=[("disabled", "#f4f7f7")])
    style.configure("Band.TButton", background=BAND, foreground="#e8f0f2", bordercolor="#4d7280",
                    lightcolor=BAND, darkcolor=BAND, padding=(12, 5))
    style.map("Band.TButton", background=[("disabled", BAND), ("active", BAND_HOVER)],
              lightcolor=[("active", BAND_HOVER)], darkcolor=[("active", BAND_HOVER)],
              foreground=[("disabled", "#6f8c96")], bordercolor=[("focus", "#ffffff")])
    size = tk.font.nametofont("TkDefaultFont").metrics("linespace") - 2
    images = root._check_images = [check_image(root, size, *colors) for colors in
                                   ((CARD, "#8a9aa3", None), (ACCENT, ACCENT, "#ffffff"),
                                    (SURFACE, LINE, None), ("#b8c9cc", "#b8c9cc", "#ffffff"))]
    style.element_create("Box.indicator", "image", images[0], ("disabled", "selected", images[3]),
                         ("selected", images[1]), ("disabled", images[2]), sticky="")
    style.layout("TCheckbutton", [("Checkbutton.padding", {"sticky": "nswe", "children": [
        ("Box.indicator", {"side": "left", "sticky": ""}),
        ("Checkbutton.focus", {"side": "left", "sticky": "w",
                               "children": [("Checkbutton.label", {"sticky": "nswe"})]})]})])
    style.configure("TCheckbutton", padding=(0, 4))
    style.map("TCheckbutton", background=[("active", SURFACE)],
              indicatorbackground=[("disabled", SURFACE), ("selected", CARD)],
              foreground=[("disabled", "#9aa7ae")])
    style.configure("Treeview", background=CARD, fieldbackground=CARD, foreground=INK, rowheight=row_height,
                    bordercolor=CARD, font=(FONT, 10))
    style.map("Treeview", background=[("selected", "#cfe6e8")], foreground=[("selected", INK)])
    style.configure("Treeview.Heading", background=SURFACE, foreground=MUTED, relief="flat",
                    font=(FONT, 9, "bold"), padding=(8, 6))
    style.map("Treeview.Heading", background=[("active", PALE)])
    style.configure("Vertical.TScrollbar", background=LINE, bordercolor=CARD, arrowcolor=MUTED,
                    troughcolor=CARD, lightcolor=LINE, darkcolor=LINE)
    style.map("Vertical.TScrollbar", background=[("active", "#b5c2c6")])
    style.configure("TCombobox", fieldbackground=CARD, background=CARD, arrowcolor=MUTED, padding=4)
    style.map("TCombobox", fieldbackground=[("readonly", CARD)], background=[("active", PALE)],
              bordercolor=[("focus", ACCENT)], selectbackground=[("readonly", CARD)],
              selectforeground=[("readonly", INK)])


def check_image(root, size, fill, border, tick):
    """Checkbox indicator drawn in pixels; clam's own indicator is a crude cross."""
    image = tk.PhotoImage(master=root, width=size + 7, height=size)  # transparent gap before the label
    image.put(border, to=(0, 0, size, size))
    image.put(fill, to=(1, 1, size - 1, size - 1))
    if tick:
        # Two strokes of a check mark, 2px thick, scaled to the box.
        width = max(2, size // 8)
        for t in range(size * 4):
            f = t / (size * 4)
            if f < 0.35:
                x, y = 0.22 + f / 0.35 * 0.2, 0.5 + f / 0.35 * 0.2
            else:
                g = (f - 0.35) / 0.65
                x, y = 0.42 + g * 0.38, 0.7 - g * 0.42
            px, py = int(x * size), int(y * size)
            image.put(tick, to=(px, py, px + width, py + width))
    return image


class TesterWindow:
    def __init__(self, root):
        self.root = root
        root.title("GPA tester")
        # Tk fonts already use points. Convert the layout's logical pixels
        # to physical pixels to retain the same apparent size on Windows.
        scale = round(root.winfo_fpixels("1i")) / 96 if sys.platform == "win32" else 1
        def pixels(value):
            return round(value * scale)

        root.geometry(f"{pixels(1080)}x{pixels(700)}")
        root.minsize(pixels(780), pixels(480))
        apply_style(root, pixels(28))
        self.source = None
        self.rules_path = DEFAULT_RULES
        self.overrides = {}
        self.config = {}
        self.rows = {}
        self.checked = set()
        self.inventory = defaultdict(set)
        self.busy = False
        self.controls = []
        def button(parent, text, command, side="left", style="TButton"):
            item = ttk.Button(parent, text=text, command=command, style=style, takefocus=True)
            item.pack(side=side, padx=(0, 8) if side == "left" else (8, 0))
            self.controls.append(item)
            return item
        header = ttk.Frame(root, style="Band.TFrame", padding=(24, 16, 24, 14))
        header.pack(fill="x")
        title = ttk.Frame(header, style="Band.TFrame")
        title.pack(side="left")
        ttk.Label(title, text="GPA tester", style="BandTitle.TLabel").pack(anchor="w")
        ttk.Label(title, text="Pregledajte predložene popravke projekata i spremite samo one koje označite.",
                  style="BandNote.TLabel").pack(anchor="w")
        button(header, "Postavke točke…", self.edit_point, "right", "Band.TButton")
        button(header, "Spremi pravila kao…", self.save_rules, "right", "Band.TButton")
        button(header, "Učitaj pravila…", self.choose_rules, "right", "Band.TButton")
        ttk.Frame(root, style="Rule.TFrame", height=3).pack(fill="x")
        frame = ttk.Frame(root, padding=(24, 16, 24, 18))
        frame.pack(fill="both", expand=True)
        frame.columnconfigure(1, weight=1)
        frame.rowconfigure(2, weight=1)
        ttk.Label(frame, text="Projekt", style="Field.TLabel").grid(row=0, column=0, sticky="w", padx=(0, 16))
        source = ttk.Frame(frame)
        source.grid(row=0, column=1, sticky="ew")
        button(source, "Otvori projekt…", lambda: self.choose(False))
        button(source, "Otvori mapu…", lambda: self.choose(True))
        self.path_label = ttk.Label(source, text="Još nije odabran projekt ni mapa.", style="Path.TLabel")
        self.path_label.pack(side="left", padx=(8, 0))
        ttk.Label(frame, text="Skupine", style="Field.TLabel").grid(row=1, column=0, sticky="w",
                                                                    padx=(0, 16), pady=(12, 0))
        filters = ttk.Frame(frame)
        filters.grid(row=1, column=1, sticky="ew", pady=(12, 0))
        self.groups = {}
        for group in GROUPS:
            var = tk.BooleanVar(value=True)
            self.groups[group] = var
            item = ttk.Checkbutton(filters, text=LABELS[group], variable=var, command=self.clear)
            item.pack(side="left", padx=(0, 16))
            self.controls.append(item)
        button(filters, "Pregledaj", self.preview, "right", "Primary.TButton")
        panel = ttk.Frame(frame, style="Card.TFrame", padding=1)
        panel.grid(row=2, column=0, columnspan=2, sticky="nsew", pady=(16, 14))
        self.tree = ttk.Treeview(panel, columns=("project", "old", "new"), selectmode="browse")
        for key, label, width in (("#0", "Grupa / pravilo / stavka", 360), ("project", "Projekt", 260),
                                  ("old", "Trenutačno", 120), ("new", "Predloženo", 120)):
            self.tree.heading(key, text=label, anchor="w")
            self.tree.column(key, width=pixels(width), minwidth=pixels(80))
        self.tree.tag_configure("group", font=(FONT, 10, "bold"), background=PALE, foreground=INK)
        self.tree.tag_configure("rule", font=(FONT, 9, "bold"))
        self.tree.tag_configure("note", foreground=MUTED)
        self.tree.tag_configure("error", foreground=DANGER)
        scroll = ttk.Scrollbar(panel, orient="vertical", command=self.tree.yview)
        self.tree.configure(yscrollcommand=scroll.set)
        scroll.pack(side="right", fill="y")
        self.tree.pack(fill="both", expand=True)
        self.tree.bind("<ButtonRelease-1>", self.click)
        self.tree.bind("<space>", lambda _: self.toggle(self.tree.focus()))
        footer = ttk.Frame(frame)
        footer.grid(row=3, column=0, columnspan=2, sticky="ew")
        self.status = tk.StringVar(value="Odaberite projekt, zatim pokrenite pregled.")
        ttk.Label(footer, textvariable=self.status, style="Muted.TLabel", wraplength=620).pack(side="left")
        self.save_button = ttk.Button(footer, text=SAVE_TEXT, command=self.save, style="Primary.TButton")
        self.save_button.pack(side="right")
        self.save_button.state(["disabled"])

    def clear(self):
        self.tree.delete(*self.tree.get_children())
        self.rows.clear()
        self.checked.clear()
        self.inventory.clear()
        self.save_button.configure(text=SAVE_TEXT)
        self.save_button.state(["disabled"])
        self.status.set("Pokrenite pregled za trenutni odabir.")

    def choose(self, folder):
        path = filedialog.askdirectory() if folder else filedialog.askopenfilename(filetypes=[("GPA", "*.gpa")])
        if path:
            self.source = Path(path)
            self.path_label.configure(text=f"{self.source}   ·   {self.rules_path.name}")
            self.clear()

    def choose_rules(self):
        path = filedialog.askopenfilename(filetypes=[("JSON", "*.json")])
        if path:
            try:
                load_rules(path)
            except ERRORS as exc:
                messagebox.showerror("Pravila", str(exc))
                return
            self.rules_path = Path(path)
            self.overrides.clear()
            self.path_label.configure(text=f"{self.source or ''}   ·   {self.rules_path}")
            self.clear()

    def edit_point(self):
        try:
            configured = self.current_rules().get("Datapoints", {})
            point_rules = {name.casefold(): rule for name, rule in configured.items()}
        except ERRORS as exc:
            messagebox.showerror("Pravila", str(exc))
            return
        dlg = tk.Toplevel(self.root)
        dlg.title("Postavke podatkovne točke")
        dlg.transient(self.root)
        dlg.grab_set()
        dlg.resizable(False, False)
        body = ttk.Frame(dlg, padding=(20, 16))
        body.pack(fill="both", expand=True)
        ttk.Label(body, text="Točan prikazani naziv točke").pack(anchor="w")
        name = ttk.Combobox(body, values=sorted(set(self.inventory) | set(configured), key=str.casefold), width=48)
        name.pack(fill="x")
        state = ttk.Label(body, text="Odaberite naziv iz pregleda ili ga upišite.", wraplength=390,
                          style="Muted.TLabel")
        state.pack(anchor="w", pady=6)
        def show_values(*_):
            values = self.inventory.get(name.get(), set())
            state.configure(text="\n".join(f"Initial: {a}    Default: {b or '—'}    Keep: {c}" for a,b,c in sorted(values))
                            or "Upišite naziv kako je prikazan u GPA-u.")
            for key, box in fields.items():
                box.set(point_rules.get(name.get().strip().casefold(), {}).get(key, "Bez pravila"))
        name.bind("<<ComboboxSelected>>", show_values)
        name.bind("<FocusOut>", show_values)
        fields = {}
        for key, label, options in zip(DP_FIELDS, ("Initial value", "Default value (binarna točka)", "Keep value"),
                                       (("none", "defaultvalue"), ("0", "1"), ("true", "false"))):
            ttk.Label(body, text=label).pack(anchor="w", pady=(5, 0))
            box = ttk.Combobox(body, state="readonly", values=("Bez pravila", *options))
            box.current(0)
            box.pack(fill="x")
            fields[key] = box
        def accept():
            label = name.get().strip()
            targets = {key: box.get() for key, box in fields.items() if box.current() > 0}
            if not label:
                messagebox.showerror("Datapoints", "Unesite točan naziv točke.", parent=dlg)
                return
            self.overrides[label.casefold()] = (label, targets)
            self.groups["Datapoints"].set(True)
            self.clear()
            dlg.destroy()
            if self.source:
                self.preview()
        ttk.Button(body, text="Koristi ove postavke u pregledu", command=accept,
                   style="Primary.TButton").pack(anchor="e", pady=(16, 0))

    def relative(self, path):
        return path.relative_to(self.source) if self.source.is_dir() else Path(path.name)

    def current_rules(self):
        config = load_rules(self.rules_path)
        points = config.setdefault("Datapoints", {})
        for existing in list(points):
            if existing.casefold() in self.overrides:
                del points[existing]
        points.update((name, values) for name, values in self.overrides.values() if values)
        return config

    def save_rules(self):
        path = filedialog.asksaveasfilename(title="Nova datoteka pravila", defaultextension=".json",
                                            filetypes=[("JSON", "*.json")])
        if path:
            try:
                config = self.current_rules()
                with Path(path).open("x", encoding="utf-8") as stream:
                    json.dump(config, stream, ensure_ascii=False, indent=2)
                    stream.write("\n")
            except ERRORS as exc:
                messagebox.showerror("Pravila", str(exc))
                return
            self.status.set(f"Pravila spremljena u {path}")

    def start_jobs(self, jobs, finish):
        self.busy = True
        self.save_button.state(["disabled"])
        for item in self.controls:
            item.state(["disabled"])
        def step():
            try:
                self.status.set(next(jobs))
            except StopIteration:
                self.busy = False
                for item in self.controls:
                    item.state(["!disabled"])
                finish()
                return
            except ERRORS as exc:
                self.busy = False
                for item in self.controls:
                    item.state(["!disabled"])
                self.clear()
                messagebox.showerror("GPA tester", str(exc))
                return
            self.root.after(5, step)
        step()

    def preview(self):
        if not self.source:
            messagebox.showinfo("Pregled", "Odaberite projekt ili mapu.")
            return
        self.clear()
        active = [g for g,v in self.groups.items() if v.get()]
        try:
            if not active:
                raise ValueError("Odaberite barem jednu skupinu.")
            paths = project_sources(self.source)
            self.config = self.current_rules()
        except ERRORS as exc:
            messagebox.showerror("Pregled", str(exc))
            return
        errors = []
        def jobs():
            for i, path in enumerate(paths, 1):
                relative = self.relative(path)
                yield f"Pregled {i}/{len(paths)}  ·  {relative}"
                try:
                    files = read_archive(path)
                    if "Datapoints" in active:
                        for k, raw in files.items():
                            if k.endswith(".xml") and k.rsplit("/", 2)[-2] in ("internaldatapoints", "knxdatapoints"):
                                n = ET.fromstring(raw)
                                self.inventory[field(n,"EntityName")].add(tuple(field(n, key) for key in DP_FIELDS))
                    checks, notes = checked_repair(files, self.config, active)
                    for row in checks:
                        if row.changed:
                            self.add_row(path, row)
                    for note in notes:
                        if note.startswith(("Datapoints", "G1")):
                            self.tree.insert("", "end", text=note, values=(str(relative),), tags=("note",))
                except ERRORS as exc:
                    errors.append(path)
                    self.tree.insert("", "end", text=str(exc), values=(str(relative), "Greška"), tags=("error",))
        self.start_jobs(jobs(), lambda: self.status.set(
            f"Projekti: {len(paths)}   ·   Za popravak: {len(self.rows)}   ·   Greške: {len(errors)}"))

    def add_row(self, path, row):
        group = row.rule.split(".", 1)[0]
        if not self.tree.exists(group):
            self.tree.insert("", "end", iid=group, text="☐ " + LABELS[group], open=True, tags=("group",))
        if not self.tree.exists(row.rule):
            self.tree.insert(group, "end", iid=row.rule, text="☐ " + row.rule.split(".", 1)[1], tags=("rule",))
        item = self.tree.insert(row.rule, "end", text="☐ " + row.widget,
                                values=(str(self.relative(path)), row.old, row.wanted))
        self.rows[item] = path, row

    def click(self, event):
        if self.tree.identify_region(event.x, event.y) not in ("tree", "cell"):
            return
        if "indicator" not in self.tree.identify_element(event.x, event.y):
            self.toggle(self.tree.identify_row(event.y))

    def toggle(self, item):
        if self.busy or not item:
            return
        def leaves(node):
            if node in self.rows:
                return {node}
            return {leaf for child in self.tree.get_children(node) for leaf in leaves(child)}
        targets = leaves(item)
        if not targets:
            return
        if targets <= self.checked:
            self.checked -= targets
        else:
            self.checked |= targets
        def mark(node):
            subset = leaves(node)
            if subset:
                symbol = "☑" if subset <= self.checked else "◩" if subset & self.checked else "☐"
                self.tree.item(node, text=symbol + self.tree.item(node, "text")[1:])
            for child in self.tree.get_children(node):
                mark(child)
        for group in self.tree.get_children():
            mark(group)
        self.status.set(f"Odabrano {len(self.checked)} od {len(self.rows)} izmjena.")
        self.save_button.configure(text=f"Spremi odabrane izmjene ({len(self.checked)})…" if self.checked else SAVE_TEXT)
        self.save_button.state(["!disabled" if self.checked else "disabled"])

    def save(self):
        folder = filedialog.askdirectory(title="Odaberite izlaznu mapu")
        if not folder:
            return
        dest = Path(folder)
        try:
            if self.source.is_dir():
                check_output_folder(self.source, dest)
            selections = defaultdict(dict)
            for item in self.checked:
                path, row = self.rows[item]
                selections[path][row.key] = (row.old, row.wanted)
            report = dest / ("GPA-izvjestaj-" + datetime.now().strftime("%Y%m%d-%H%M%S-%f") + ".txt")
            stream = report.open("x", encoding="utf-8-sig")
        except ERRORS as exc:
            messagebox.showerror("Spremanje", str(exc))
            return
        errors = []
        def jobs():
            with stream:
                for path, selected in sorted(selections.items()):
                    relative = self.relative(path)
                    yield f"Spremanje  ·  {relative}"
                    groups = {rule.split(".", 1)[0] for _, rule in selected}
                    try:
                        process(path, dest / relative, stream, only_fixes=True, config=self.config,
                                groups=groups, selected=selected, display_name=relative)
                    except ERRORS as exc:
                        print(f"[GREŠKA] {relative}: {exc}", file=stream)
                        errors.append(f"{relative}: {exc}")
        def finish():
            self.status.set(f"Spremljeni projekti: {len(selections)-len(errors)}   ·   Greške: {len(errors)}")
            self.save_button.state(["!disabled"])
            messagebox.showinfo("Spremanje", self.status.get() + f"\nIzvještaj: {report}" +
                                ("\n" + "\n".join(errors[:3]) if errors else ""))
        self.start_jobs(jobs(), finish)


def main():
    enable_native_dpi()
    root = tk.Tk()
    TesterWindow(root)
    root.mainloop()


if __name__ == "__main__":
    main()
