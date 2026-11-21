// Image locks: only one collaborator may edit an object type's images (animations editor) at a time.
// When they close the editor, the new animations/frames are serialised through the SDK bridge and
// applied on everyone else's project. Live pixel co-editing is out of scope (owner decision).
import type { AnimData, FrameData, ImageOp } from "@cc/shared";
import type { CollabClient } from "../client.js";
import { SEL } from "../selectors.js";
import { every, log, quiet, synthKey } from "../dom.js";
import { health } from "../health.js";
import type { UI } from "../ui/ui.js";
import { getSdk, typeReady, type SdkAnimation, type SdkAnimationFrame, type SdkObjectType } from "../sdk.js";

/** Detects an open animations/image editor and returns the object type name it edits. */
export function detectImageEditor(): { el: Element; typeName: string } | null {
  for (const d of document.querySelectorAll(SEL.imageEditorDialog)) {
    if (!(d as HTMLDialogElement).open && !(d as HTMLElement).offsetParent) continue;
    const cap = (d.querySelector(SEL.dlgCaption)?.textContent ?? (d as HTMLElement).innerText.split("\n")[0] ?? "").trim();
    const m = SEL.imageEditorCaption.exec(cap);
    if (m) return { el: d, typeName: m[1].trim() };
  }
  return null;
}

export class ImageLocks {
  private editing: { typeName: string; el: Element } | null = null;
  /** Lock keys the user asked to be told about when they become free. */
  private watching = new Set<string>();
  private lastBeat = 0;

  constructor(
    private client: CollabClient,
    private ui: UI,
  ) {
    every(300, () => health.enabled("images") && this.tick());
    // D63: react the moment an editor opens (was up to 300 ms later), so a locked one closes before
    // the user can draw in it.
    let soon = false;
    const onDom = () => {
      if (soon) return;
      soon = true;
      queueMicrotask(() => {
        soon = false;
        if (health.enabled("images")) this.tick();
      });
    };
    // only dialogs opening (the open attribute) and top-level insertions: a subtree childList observer fires for
    // every event sheet row Construct renders
    new MutationObserver(onDom).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
    new MutationObserver(onDom).observe(document.body, { childList: true });
    this.installGuard();
    client.on("lock", (key, holder) => {
      if (!holder && key.startsWith("img:")) this.ui.banner(key, null); // lock banner no longer applies
      if (!holder && this.watching.delete(key)) {
        const tn = key.slice(4);
        this.ui.toast(`🔓 ${tn}'s images are free. You can edit them now.`, undefined, 8000);
      }
      if (!this.editing || key !== `img:${this.editing.typeName}`) return;
      if (holder && holder !== client.sessionId) this.kickOut(holder);
    });
    client.on("op", (op, sid) => {
      if (op.k === "img.replace") quiet(this.applyRemote(op, sid));
    });
  }

  private tick() {
    if (!this.client.live) return;
    const ed = detectImageEditor();
    if (ed && !this.editing) {
      const key = `img:${ed.typeName}`;
      const holder = this.client.lockHolder(key);
      if (holder && holder !== "me") return this.kickOut(this.client.locks.get(key)!, ed.el, ed.typeName);
      this.editing = { typeName: ed.typeName, el: ed.el };
      this.client.acquireLock(key, 120_000);
      this.client.setPresence({ editingImagesOf: ed.typeName }, true);
    } else if (this.editing && (!ed || ed.typeName !== this.editing.typeName)) {
      const done = this.editing;
      this.editing = null;
      this.client.setPresence({ editingImagesOf: null }, true);
      quiet(this.publish(done.typeName));
    } else if (this.editing && Date.now() - this.lastBeat > 5000) {
      this.lastBeat = Date.now();
      this.client.acquireLock(`img:${this.editing.typeName}`, 120_000); // heartbeat refresh
    }
  }

  /** Until the server confirms our lock, input in the editor's work areas is held back (D63): two
   *  people opening the same object's editor at the same moment can't both start drawing. */
  private installGuard() {
    let lastHint = 0;
    const guard = (e: Event) => {
      const ed = this.editing;
      if (!e.isTrusted || !ed || !this.client.live || this.client.lockHolder(`img:${ed.typeName}`) === "me") return;
      const t = e.target as Element | null;
      if (!t?.closest?.(SEL.imageEditorDialog)) return;
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !t.closest(SEL.imageEditorWork)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type === "pointerdown" || e.type === "keydown") {
        if (Date.now() - lastHint > 1500) this.ui.toast(`Checking nobody else is editing ${ed.typeName}'s images…`, undefined, 1500);
        lastHint = Date.now();
      }
    };
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick", "keydown", "wheel", "drop"])
      window.addEventListener(type, guard, { capture: true, passive: false });
  }

  private kickOut(holderSid: string, el?: Element, typeName?: string) {
    const name = this.client.memberName(holderSid);
    const color = this.client.members.get(holderSid)?.user.color;
    const target = el ?? this.editing?.el;
    const tn = typeName ?? this.editing?.typeName ?? "this object";
    // Bumped after we'd started (both opened it at the same moment): stop saying we're editing it.
    if (this.editing) this.client.setPresence({ editingImagesOf: null }, true);
    this.editing = null;
    if (target) {
      synthKey(target, "Escape", "Escape", 27);
      (target as HTMLDialogElement).close?.();
    }
    const key = `img:${tn}`;
    if (this.watching.has(key)) return;
    this.ui.banner(key, `🔒 ${name} is editing ${tn}'s images. You can edit them when ${name} closes the editor.`, color, {
      label: "Notify me when free",
      run: () => {
        this.watching.add(key);
        this.ui.banner(key, `🔔 You'll be told when ${name} is done with ${tn}'s images.`, color, {
          label: "Cancel",
          run: () => {
            this.watching.delete(key);
            this.ui.banner(key, null);
          },
        });
      },
    });
  }

  /** Send an object type's images without the editor (a new type, D56): takes the image lock first. */
  async share(typeName: string) {
    const key = `img:${typeName}`;
    if (this.client.lockHolder(key) && this.client.lockHolder(key) !== "me") return; // someone's editing them
    this.client.acquireLock(key, 30_000);
    for (let i = 0; i < 40 && this.client.lockHolder(key) !== "me"; i++) await new Promise((r) => setTimeout(r, 50));
    if (this.client.lockHolder(key) !== "me") return;
    await this.publish(typeName);
  }

  private async publish(typeName: string) {
    const key = `img:${typeName}`;
    try {
      const sdk = getSdk();
      if (!sdk) return this.ui.toast("Image changes can't be shared: add the Construct Collab object to the project.", "#FFC53D");
      const ot = sdk.project.GetObjectTypeByName(typeName);
      if (!ot) return;
      const animations = await serialise(ot, (hash, mime, data) => this.client.putBlob(hash, mime, data));
      if (animations) this.client.submit({ k: "img.replace", objectType: typeName, animations });
    } catch (e) {
      log("image publish failed", e);
    } finally {
      // release after the op is queued (server checks the lock when it processes the op)
      setTimeout(() => this.client.releaseLock(key), 500);
    }
  }

  private async applyRemote(op: ImageOp, sid: string) {
    const sdk = getSdk();
    if (!sdk) return;
    let ot = sdk.project.GetObjectTypeByName(op.objectType);
    // A new type's images can arrive just before the type itself (D56): wait a little for it.
    for (let i = 0; i < 120 && !typeReady(op.objectType); i++) await new Promise((r) => setTimeout(r, 250));
    ot = typeReady(op.objectType) ? sdk.project.GetObjectTypeByName(op.objectType) : null;
    if (!ot) return;
    try {
      await applyAnimations(ot, op.animations, (h) => this.client.getBlob(h));
      this.ui.toast(`⟳ ${op.objectType} images updated by ${this.client.memberName(sid)}`, this.client.members.get(sid)?.user.color);
    } catch (e) {
      log("image apply failed", e);
      this.ui.toast(`Couldn't apply ${op.objectType}'s new images.`, "#E5484D");
    }
  }
}

// ------------------------------------------------------------------ serialisation helpers
async function blobToB64(b: Blob): Promise<{ hash: string; data: string }> {
  const buf = await b.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buf);
  const hash = [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, "0")).join("");
  let s = "";
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { hash, data: btoa(s) };
}
function b64ToBlob(data: string, mime: string): Blob {
  const bin = atob(data);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

async function frameData(f: SdkAnimationFrame, put: (h: string, m: string, d: string) => void): Promise<FrameData> {
  const blob = await f.GetBlob();
  const { hash, data } = await blobToB64(blob);
  put(hash, blob.type || "image/png", data);
  const poly = f.GetCollisionPoly();
  return {
    blob: hash,
    duration: f.GetDuration(),
    originX: f.GetOriginX(),
    originY: f.GetOriginY(),
    imagePoints: f.GetImagePoints().map((p) => ({ name: p.GetName(), x: p.GetX(), y: p.GetY() })),
    collisionPoly: poly.IsDefault() ? null : poly.GetPoints(),
  };
}

async function serialise(ot: SdkObjectType, put: (h: string, m: string, d: string) => void): Promise<AnimData[] | null> {
  const anims = ot.GetAnimations?.();
  if (anims) {
    const out: AnimData[] = [];
    for (const a of anims) {
      const frames: FrameData[] = [];
      for (const f of a.GetFrames()) frames.push(await frameData(f, put));
      out.push({
        name: a.GetName(),
        speed: a.GetSpeed(),
        loop: a.IsLooping(),
        pingPong: a.IsPingPong(),
        repeatCount: a.GetRepeatCount(),
        repeatTo: a.GetRepeatTo(),
        frames,
      });
    }
    return out;
  }
  const img = ot.GetImage?.();
  if (img) return [{ name: "", speed: 0, loop: false, pingPong: false, repeatCount: 0, repeatTo: 0, frames: [await frameData(img, put)] }];
  return null;
}

async function applyFrame(f: SdkAnimationFrame, d: FrameData, blob: Blob) {
  await f.ReplaceBlobAndDecode(blob);
  f.SetDuration(d.duration);
  f.SetOriginX(d.originX);
  f.SetOriginY(d.originY);
  const existing = f.GetImagePoints();
  d.imagePoints.forEach((p, i) => {
    const ip = existing[i] as unknown as { SetName?(n: string): void; SetX?(v: number): void; SetY?(v: number): void } | undefined;
    if (ip) {
      ip.SetName?.(p.name);
      ip.SetX?.(p.x);
      ip.SetY?.(p.y);
    } else f.AddImagePoint?.(p.name, p.x, p.y);
  });
  const poly = f.GetCollisionPoly();
  if (d.collisionPoly) poly.SetPoints(d.collisionPoly);
  else poly.Reset();
}

async function applyAnimations(ot: SdkObjectType, data: AnimData[], getBlob: (h: string) => Promise<{ mime: string; data: string } | null>) {
  const fetchBlob = async (h: string) => {
    const b = await getBlob(h);
    if (!b) throw new Error(`missing blob ${h}`);
    return b64ToBlob(b.data, b.mime);
  };
  const anims = ot.GetAnimations?.();
  if (!anims) {
    const img = ot.GetImage?.();
    const d = data[0]?.frames[0];
    if (img && d) await applyFrame(img, d, await fetchBlob(d.blob));
    return;
  }
  const byName = new Map<string, SdkAnimation>(anims.map((a) => [a.GetName(), a]));
  for (const ad of data) {
    let a = byName.get(ad.name);
    if (!a) {
      if (!ad.frames.length || !ot.AddAnimation) continue;
      a = await ot.AddAnimation(ad.name, await fetchBlob(ad.frames[0].blob));
    }
    a.SetSpeed(ad.speed);
    a.SetLooping(ad.loop);
    a.SetPingPong(ad.pingPong);
    a.SetRepeatCount(ad.repeatCount);
    a.SetRepeatTo(ad.repeatTo);
    let frames = a.GetFrames();
    for (let i = 0; i < ad.frames.length; i++) {
      const blob = await fetchBlob(ad.frames[i].blob);
      if (!frames[i]) {
        await a.AddFrame(blob);
        frames = a.GetFrames();
      }
      await applyFrame(frames[i], ad.frames[i], blob);
    }
    for (let i = frames.length - 1; i >= ad.frames.length; i--) frames[i].Delete();
    byName.delete(ad.name);
  }
  // animations removed by the editor (keep at least one)
  for (const a of byName.values()) if ((ot.GetAnimations?.()?.length ?? 0) > 1) a.Delete();
}
