// Shared UI: root overlay, collaborator strip + panel, toasts, banners, presence dots.
import { textOn, type MemberState } from "@cc/shared";
import type { CollabClient } from "../client.js";
import { h, every } from "../dom.js";
import { SEL } from "../selectors.js";
import { getDocTabs } from "../editor.js";
import { CSS } from "./styles.js";
import { watchTheme } from "./theme.js";

export interface UIHooks {
  onLeave: () => void;
  /** Opens the app's home window (profile, host, join). Absent outside the app. */
  onOpenHome?: () => void;
  onFollow: (sessionId: string | null) => void;
  following: () => string | null;
  room: () => { url: string; name?: string; hosting?: boolean } | null;
  /** Active event sheet name, if any (enables "Resync this sheet"). */
  activeSheet?: () => string | null;
  onResyncSheet?: (sheet: string) => void;
  /** "Sync entire project": host shares a fresh copy everyone opens; others ask the host (D64). */
  onSyncProject?: () => void;
  addon?: () => "missing" | "installed" | "in-project";
  onInstallAddon?: () => void;
}

export function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
}

export function avatar(name: string, color: string, extra = ""): HTMLElement {
  const a = h("span", { className: `cc-avatar ${extra}`, title: name }, initials(name));
  a.style.setProperty("--c", color);
  return a;
}

export function describeWhere(m: MemberState): string {
  const p = m.presence;
  const parts: string[] = [];
  if (p.doc) parts.push(p.doc.name);
  if (p.typing) parts.push(`typing…`);
  if (p.editingImagesOf) parts.push(`🔒 ${p.editingImagesOf} images`);
  if (p.idle) parts.push("idle");
  return parts.join(" · ") || "—";
}

export class UI {
  root: HTMLElement;
  private toasts: HTMLElement;
  private strip: HTMLElement;
  private panel: HTMLElement | null = null;
  private banners = new Map<string, HTMLElement>();
  /** Re-render the panel if it's open. */
  refresh() {
    if (this.panel) this.renderPanel();
  }

  constructor(
    private client: CollabClient,
    private hooks: UIHooks,
  ) {
    const style = h("style", {}, CSS);
    style.id = "cc-style";
    document.head.append(style);
    this.root = h("div", { id: "cc-root" });
    document.body.append(this.root);
    this.toasts = h("div", { className: "cc-toasts" });
    this.root.append(this.toasts);
    watchTheme(document.documentElement);

    this.strip = h("div", { className: "cc-strip" });
    this.mountStrip();
    // Construct may rebuild its toolbar; keep the strip mounted.
    every(2000, () => this.mountStrip());

    client.on("status", () => this.renderStrip());
    client.on("members", () => {
      this.renderStrip();
      this.renderDots();
    });
    client.on("presence", () => {
      this.renderStrip();
      this.renderDots();
    });
    client.on("lock", () => this.renderDots());
    client.on("notice", (level, text) => this.toast(text, level === "error" ? "#E5484D" : level === "warn" ? "#FFC53D" : undefined));

    // Project bar & tabs get re-rendered by Construct; re-apply dots when their DOM changes.
    const pb = document.querySelector(SEL.projectBar);
    let t: ReturnType<typeof setTimeout> | null = null;
    const obs = new MutationObserver((recs) => {
      if (recs.every((r) => [...r.addedNodes].every((n) => (n as Element).hasAttribute?.("data-cc")))) return;
      if (t) clearTimeout(t);
      t = setTimeout(() => this.renderDots(), 120);
    });
    if (pb) obs.observe(pb, { childList: true, subtree: true });
    const tb = document.querySelector(SEL.mainTabbar);
    if (tb) obs.observe(tb, { childList: true, subtree: true, attributes: true, attributeFilter: ["active", "title"] });
    this.renderStrip();
  }

  private mountStrip() {
    if (this.strip.isConnected) return;
    const anchor = document.querySelector(SEL.userAccountWrap);
    if (anchor?.parentElement) anchor.parentElement.insertBefore(this.strip, anchor);
    else {
      this.strip.style.cssText = "position:fixed;top:4px;right:220px;pointer-events:auto;z-index:2147483001";
      document.body.append(this.strip);
    }
  }

  renderStrip() {
    const c = this.client;
    this.strip.replaceChildren();
    if (c.live) {
      const me = avatar(c.settings.name, c.color, "me");
      me.title = `${c.settings.name} (you)`;
      this.strip.append(me);
      const others = [...c.members.values()];
      for (const m of others.slice(0, 4)) {
        const a = avatar(m.user.name, m.user.color);
        a.title = `${m.user.name}: ${describeWhere(m)}${this.hooks.following() === m.sessionId ? " (following)" : ""}\nClick to follow`;
        if (m.presence.typing) a.append(h("span", { className: "cc-badge" }, "✎"));
        else if (m.presence.editingImagesOf) a.append(h("span", { className: "cc-badge" }, "🔒"));
        a.onclick = () => this.hooks.onFollow(this.hooks.following() === m.sessionId ? null : m.sessionId);
        this.strip.append(a);
      }
      if (others.length > 4) this.strip.append(h("span", { className: "cc-more" }, `+${others.length - 4}`));
    }
    const label =
      c.status === "live"
        ? `Live · ${c.members.size + 1}`
        : c.status === "connecting"
          ? "Connecting…"
          : c.status === "rejected"
            ? "Rejected"
            : c.status === "error"
              ? "Offline (retrying)"
              : "Collab";
    const st = h("span", { className: "cc-status", title: c.statusText || "Construct Collab" }, label);
    st.dataset.s = c.status;
    st.onclick = (e) => {
      e.stopPropagation();
      this.togglePanel(st);
    };
    this.strip.append(st);
    if (this.panel) this.renderPanel();
  }

  private togglePanel(anchor: HTMLElement) {
    if (this.panel) {
      this.panel.remove();
      this.panel = null;
      return;
    }
    this.panel = h("div", { className: "cc-panel cc-interactive" });
    const r = anchor.getBoundingClientRect();
    this.panel.style.top = `${r.bottom + 6}px`;
    this.panel.style.right = `${Math.max(8, innerWidth - r.right)}px`;
    this.root.append(this.panel);
    this.renderPanel();
    const close = (e: MouseEvent) => {
      if (this.panel && !this.panel.contains(e.target as Node) && e.target !== anchor) {
        this.panel.remove();
        this.panel = null;
        document.removeEventListener("pointerdown", close, true);
      }
    };
    document.addEventListener("pointerdown", close, true);
  }

  private renderPanel() {
    const p = this.panel!;
    const c = this.client;
    p.replaceChildren();
    if (c.live) {
      p.append(h("h4", {}, h("span", {}, `Room: ${c.roomName}`), h("span", {}, `${c.members.size + 1} online`)));
      const row = (name: string, color: string, where: string, sid?: string) => {
        const r = h("div", { className: "cc-row" }, avatar(name, color), h("span", {}, name), h("span", { className: "cc-where" }, where));
        if (sid) {
          const f = h("button", { className: "cc-btn" }, this.hooks.following() === sid ? "Unfollow" : "Follow");
          f.onclick = () => this.hooks.onFollow(this.hooks.following() === sid ? null : sid);
          r.append(f);
        }
        p.append(r);
      };
      row(`${c.settings.name} (you)`, c.color, `${c.role}${c.myPresence.doc ? " · " + c.myPresence.doc.name : ""}`);
      for (const m of c.members.values()) row(m.user.name, m.user.color, describeWhere(m), m.sessionId);
      p.append(h("hr"));
      const r = this.hooks.room();
      p.append(h("div", { className: "cc-hint" }, r?.hosting ? "You're hosting this room on this computer." : `Connected to ${c.settings.serverUrl.replace(/^wss?:\/\//, "").replace(/\/ws$/, "")}`));
      const btns = h("div", { className: "cc-btns" });
      const sheet = this.hooks.activeSheet?.();
      if (sheet && this.hooks.onResyncSheet) {
        const rs = h("button", { className: "cc-btn" }, "Resync this sheet");
        rs.title = `Send your copy of "${sheet}" to everyone (use when copies look different)`;
        rs.onclick = () => this.hooks.onResyncSheet!(sheet);
        btns.append(rs);
      }
      if (this.hooks.onOpenHome) {
        const home = h("button", { className: "cc-btn" }, "Collab window");
        home.title = "Profile, hosting and invite details";
        home.onclick = () => this.hooks.onOpenHome!();
        btns.append(home);
      }
      const leave = h("button", { className: "cc-btn" }, "Leave room");
      leave.onclick = () => this.hooks.onLeave();
      btns.append(leave);
      p.append(btns);
      if (this.hooks.onSyncProject) p.append(this.syncProjectLink(!!r?.hosting));
      this.renderAddon(p);
      return;
    }
    p.append(h("h4", {}, h("span", {}, "Construct Collab"), h("span", { style: { color: "var(--cc-fg-muted)" } }, c.status === "offline" ? "not in a room" : c.status)));
    if (c.statusText && c.status !== "offline") p.append(h("div", { className: "cc-hint" }, c.statusText));
    const btns = h("div", { className: "cc-btns" });
    if (this.hooks.onOpenHome) {
      const home = h("button", { className: "cc-btn primary" }, "Host or join a room");
      home.onclick = () => this.hooks.onOpenHome!();
      btns.append(home);
    }
    if (c.status === "connecting" || c.status === "error") {
      const stop = h("button", { className: "cc-btn" }, "Cancel");
      stop.onclick = () => this.hooks.onLeave();
      btns.append(stop);
    }
    p.append(btns);
    p.append(h("div", { className: "cc-hint" }, "Hosting and joining happen in the Construct Collab window. Everyone must be signed in to Construct with the same tier (free/paid)."));
    this.renderAddon(p);
  }

  /** Out of the way on purpose: a small link that asks before doing anything. */
  private syncProjectLink(hosting: boolean): HTMLElement {
    const box = h("div", { className: "cc-sync" });
    const link = h("button", { className: "cc-textlink" }, "Sync entire project…");
    link.title = "Use when copies look different and resyncing a sheet doesn't fix it";
    link.onclick = () => {
      const go = h("button", { className: "cc-btn primary" }, hosting ? "Send to everyone" : "Ask the host");
      const no = h("button", { className: "cc-btn" }, "Cancel");
      go.onclick = () => {
        this.hooks.onSyncProject!();
        box.replaceChildren(h("div", { className: "cc-hint" }, hosting ? "Sending your project to everyone…" : "Asked the host. The project reopens here when it arrives."));
      };
      no.onclick = () => box.replaceChildren(link);
      box.replaceChildren(
        h(
          "div",
          { className: "cc-hint" },
          hosting
            ? "Sends your whole project to everyone. Their editors close it and open your copy (about as long as when they joined)."
            : "Asks the host for their whole project. Your editor closes this project and opens the host's copy (about as long as when you joined).",
        ),
        h("div", { className: "cc-btns" }, go, no),
      );
    };
    box.append(link);
    return box;
  }

  private renderAddon(p: HTMLElement) {
    const st = this.hooks.addon?.();
    if (!st || st === "in-project") return;
    p.append(h("hr"));
    if (st === "missing") {
      p.append(h("div", { className: "cc-hint" }, "Layout and image sync need the Construct Collab addon."));
      if (this.hooks.onInstallAddon) {
        const b = h("button", { className: "cc-btn" }, "Install addon");
        b.onclick = () => this.hooks.onInstallAddon!();
        p.append(h("div", { className: "cc-btns" }, b));
      }
    } else p.append(h("div", { className: "cc-hint" }, "Addon installed. For layout and image sync, add the Construct Collab object to the project once (right-click a layout → Insert new object)."));
  }

  /** Plain-text toast (never innerHTML: names and notices come from other users). */
  toast(text: string, color?: string, ms = 4500) {
    const t = h("div", { className: "cc-toast", role: "status" });
    t.textContent = text;
    if (color) t.style.setProperty("--c", color);
    this.toasts.append(t);
    setTimeout(() => t.remove(), ms);
  }

  banner(key: string, text: string | null, color?: string, action?: { label: string; run: () => void }) {
    this.banners.get(key)?.remove();
    this.banners.delete(key);
    if (!text) return;
    const b = h("div", { className: "cc-banner" }, text);
    if (color) b.style.setProperty("--c", color);
    if (action) {
      const btn = h("button", { className: "cc-btn" }, action.label);
      btn.onclick = action.run;
      b.append(btn);
    }
    this.root.append(b);
    this.banners.set(key, b);
  }

  /** Coloured dots on project-bar items and document tabs for documents others have open. */
  renderDots() {
    document.querySelectorAll(".cc-dots[data-cc], .cc-lockbadge[data-cc]").forEach((e) => e.remove());
    if (!this.client.live) return;
    type Entry = { color: string; name: string; active: boolean; typing: boolean };
    const byDoc = new Map<string, Entry[]>();
    for (const m of this.client.members.values()) {
      const p = m.presence;
      const seen = new Set<string>();
      const add = (kind: string, name: string, active: boolean) => {
        const k = `${kind}:${name}`;
        if (seen.has(k)) return;
        seen.add(k);
        const list = byDoc.get(k) ?? [];
        list.push({ color: m.user.color, name: m.user.name, active, typing: !!p.typing && p.typing.sheet === name && kind === "eventsheet" });
        byDoc.set(k, list);
      };
      if (p.doc) add(p.doc.kind, p.doc.name, true);
    }
    const makeDots = (list: Entry[]) => {
      const box = h("span", { className: "cc-dots" });
      box.title = list.map((e) => `${e.name}${e.active ? " (viewing)" : ""}${e.typing ? " (typing)" : ""}`).join("\n");
      for (const e of list.slice(0, 3)) {
        const d = h("span", { className: `cc-dot${e.active ? "" : " bg"}` });
        d.style.setProperty("--c", e.color);
        box.append(d);
        if (e.typing) {
          const tb = h("span", { className: "cc-typingbadge" }, "✎");
          tb.style.setProperty("--c", e.color);
          box.append(tb);
        }
      }
      if (list.length > 3) box.append(h("span", { className: "cc-dot-more" }, `+${list.length - 3}`));
      return box;
    };
    // project bar
    for (const [sel, kind] of [
      [SEL.treeLayout, "layout"],
      [SEL.treeEventSheet, "eventsheet"],
    ] as const) {
      for (const it of document.querySelectorAll(`${SEL.projectBar} ${sel}`)) {
        const nameEl = it.querySelector(`:scope > ${SEL.treeItemWrap} ${SEL.treeItemName}`);
        const list = nameEl && byDoc.get(`${kind}:${nameEl.textContent?.trim()}`);
        if (list) nameEl.after(makeDots(list));
      }
    }
    // image locks on object types
    for (const [key, holder] of this.client.locks) {
      if (!key.startsWith("img:")) continue;
      const m = this.client.members.get(holder);
      if (!m) continue;
      const typeName = key.slice(4);
      for (const it of document.querySelectorAll(`${SEL.projectBar} ${SEL.treeObjectType}`)) {
        const nameEl = it.querySelector(`:scope > ${SEL.treeItemWrap} ${SEL.treeItemName}`);
        if (nameEl?.textContent?.trim() !== typeName) continue;
        const b = h("span", { className: "cc-lockbadge", title: `${m.user.name} is editing ${typeName}'s images` }, "🔒");
        b.style.setProperty("--c", m.user.color);
        nameEl.after(b);
      }
    }
    // tabs
    for (const tab of getDocTabs()) {
      const list = byDoc.get(`${tab.kind}:${tab.name}`);
      if (list) tab.el.append(makeDots(list));
    }
  }

  followFrame(color: string | null, name?: string) {
    this.banner("follow", color ? `Following ${name} · press Esc to stop` : null, color ?? undefined);
  }
}

export { textOn };
