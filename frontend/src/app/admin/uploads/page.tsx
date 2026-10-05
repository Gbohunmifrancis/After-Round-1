"use client";

import { useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { ACCEPTED_UPLOADS, ApiError, MAX_UPLOAD_MB, admin, assetSrc, uploadAsset, type UploadedAssetView } from "@/lib/admin";
import { useAdmin } from "../_components/AdminShell";
import { Art, EmptyState, Glyph, PageHeader, SearchField, Spinner, Unavailable, copyText, fmtBytes, fmtTime, useAdminData } from "../_components/ui";

interface Job {
  id: number;
  name: string;
  size: number;
  progress: number;
  state: "queued" | "uploading" | "done" | "failed";
  error?: string;
  code?: string;
}

const OK_TYPE = /^(image\/(png|jpeg|webp|gif)|audio\/(mpeg|mp3|ogg|wav|x-wav|wave|webm|mp4|x-m4a|aac))$/;
const OK_EXT = /\.(png|jpe?g|webp|gif|mp3|ogg|oga|wav|webm|m4a)$/i;

export default function UploadsPage() {
  const { toast, confirm } = useAdmin();
  const list = useAdminData(() => admin.assets(), "assets");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [drag, setDrag] = useState(false);
  const [kind, setKind] = useState<"all" | "image" | "audio">("all");
  const [q, setQ] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  const patch = (id: number, p: Partial<Job>) => setJobs((js) => js.map((j) => (j.id === id ? { ...j, ...p } : j)));

  async function addFiles(files: FileList | File[] | null) {
    if (!files) return;
    const arr = Array.from(files);
    const fresh: (Job & { file: File })[] = arr.map((file) => {
      const id = ++seq.current;
      const tooBig = file.size > MAX_UPLOAD_MB * 1024 * 1024;
      const badType = !(OK_TYPE.test(file.type) || OK_EXT.test(file.name));
      return {
        id,
        file,
        name: file.name,
        size: file.size,
        progress: 0,
        state: tooBig || badType ? "failed" : "queued",
        error: tooBig ? `Bigger than ${MAX_UPLOAD_MB} MB.` : badType ? "Not an accepted image or sound type." : undefined,
        code: tooBig ? "UPLOAD_TOO_LARGE" : badType ? "UPLOAD_TYPE" : undefined,
      };
    });
    setJobs((js) => [...fresh.map((j): Job => ({ id: j.id, name: j.name, size: j.size, progress: j.progress, state: j.state, error: j.error, code: j.code })), ...js].slice(0, 30));
    let uploaded = 0;
    // Two at a time keeps progress readable and the server happy.
    const queue = fresh.filter((j) => j.state === "queued");
    const worker = async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const id = job.id;
        patch(id, { state: "uploading" });
        try {
          const a = await uploadAsset(job.file, (p) => patch(id, { progress: p }));
          patch(id, { state: "done", progress: 1 });
          uploaded++;
          list.setData((prev) => [a, ...(prev ?? []).filter((x) => x.id !== a.id)]);
        } catch (e) {
          patch(id, { state: "failed", error: e instanceof Error ? e.message : "Upload failed.", code: e instanceof ApiError ? e.code : undefined });
        }
      }
    };
    await Promise.all([worker(), worker()]);
    if (uploaded) {
      toast(`${uploaded} file${uploaded === 1 ? "" : "s"} uploaded.`);
      list.reload();
    }
    if (input.current) input.current.value = "";
  }

  async function remove(a: UploadedAssetView) {
    const ok = await confirm({
      title: "Delete this file?",
      body: (
        <>
          <span className="font-black text-soft">{a.originalName}</span> is removed from the server for good. Files still used by a catalog item can&apos;t be deleted; the server will say which item.
        </>
      ),
      confirmLabel: "Delete file",
    });
    if (ok === null) return;
    setDeleting(a.id);
    try {
      await admin.deleteAsset(a.id);
      list.setData((prev) => (prev ?? []).filter((x) => x.id !== a.id));
      toast(`${a.originalName} deleted.`);
    } catch (e) {
      if (e instanceof ApiError && e.code === "ASSET_IN_USE") toast(`Can't delete: in use. ${e.message}`, false);
      else toast(e instanceof Error ? e.message : "Delete failed.", false);
    } finally {
      setDeleting(null);
    }
  }

  async function copy(a: UploadedAssetView, full: boolean) {
    const text = full ? (assetSrc(a.url) ?? a.url) : a.url;
    toast((await copyText(text)) ? `Copied ${full ? "link" : "path"}: ${text}` : "Couldn't reach the clipboard.", true);
  }

  const needle = q.trim().toLowerCase();
  const shown = (list.data ?? []).filter((a) => (kind === "all" || a.kind === kind) && (!needle || a.originalName.toLowerCase().includes(needle) || a.url.includes(needle)));

  return (
    <div>
      <PageHeader eyebrow="Uploads" title="Art & sound library" sub="Upload once, then pick it for any hand, character, skin or sound. Types are checked from the file's bytes, not its name." />

      <section
        className={`relative flex flex-col items-center rounded-[1.4rem] border-[3px] border-dashed px-4 py-7 text-center transition ${drag ? "border-green-glow bg-green/15 shadow-[0_0_30px_rgba(46,211,143,.35)]" : "border-gold/50 bg-ink-deep/40"}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          addFiles(e.dataTransfer.files);
        }}
      >
        <span className={`mb-2 flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-b from-yellow to-yellow-deep text-ink shadow-[0_5px_0_#b07f12,0_10px_20px_rgba(0,0,0,.4)] ${drag ? "anim-float" : ""}`}>
          <Glyph name="upload" size={30} />
        </span>
        <p className="heading text-xl">{drag ? "Drop am!" : "Drag files here"}</p>
        <p className="mb-3 text-sm font-bold text-muted">or pick several at once</p>
        <input ref={input} type="file" multiple accept={ACCEPTED_UPLOADS.accept} className="sr-only" onChange={(e) => addFiles(e.target.files)} tabIndex={-1} aria-hidden />
        <button className="btn3d yellow" onClick={() => input.current?.click()}>
          <Icon name="plus" size={18} /> Pick files
        </button>
        <div className="mt-4 flex flex-wrap justify-center gap-1.5">
          {ACCEPTED_UPLOADS.images.map((t) => (
            <span key={t} className="chip !py-0.5 text-[10px]">
              <Icon name="sparkle" size={10} className="text-green-glow" /> {t}
            </span>
          ))}
          {ACCEPTED_UPLOADS.audio.map((t) => (
            <span key={t} className="chip !py-0.5 text-[10px]">
              <Icon name="sound" size={10} className="text-yellow" /> {t}
            </span>
          ))}
          <span className="chip !bg-coral/15 !py-0.5 text-[10px] text-coral">Max {MAX_UPLOAD_MB} MB · no SVG</span>
        </div>
      </section>

      {jobs.length > 0 && (
        <section className="panel flat mt-4 p-3">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="heading text-lg">This session</h2>
            <button className="text-xs font-black text-muted hover:text-soft" onClick={() => setJobs((js) => js.filter((j) => j.state === "uploading" || j.state === "queued"))}>
              Clear finished
            </button>
          </div>
          <ul className="space-y-1.5">
            {jobs.map((j) => (
              <li key={j.id} className="rounded-xl bg-ink-deep/60 px-3 py-2">
                <div className="flex items-center gap-2 text-sm">
                  <span className={`shrink-0 ${j.state === "done" ? "text-green-glow" : j.state === "failed" ? "text-coral" : "text-yellow"}`}>
                    <Icon name={j.state === "done" ? "check" : j.state === "failed" ? "x" : "clock"} size={16} />
                  </span>
                  <span className="min-w-0 flex-1 truncate font-bold">{j.name}</span>
                  <span className="shrink-0 text-[11px] font-bold text-muted">{fmtBytes(j.size)}</span>
                </div>
                {(j.state === "uploading" || j.state === "queued") && (
                  <div className="xpbar mt-1.5">
                    <span style={{ width: `${Math.round(j.progress * 100)}%` }} />
                  </div>
                )}
                {j.state === "failed" && (
                  <p className="mt-1 text-xs font-bold text-coral">
                    {j.code && <code className="mr-1 rounded bg-coral/20 px-1 text-[10px]">{j.code}</code>}
                    {j.error}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="panel flat mt-5 p-3 sm:p-4">
        <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center">
          <h2 className="title-3d text-2xl sm:mr-2">Library</h2>
          <SearchField value={q} onChange={setQ} placeholder="Search file names" />
          <div className="flex gap-1 rounded-2xl bg-ink-deep/70 p-1 shadow-[inset_0_2px_6px_rgba(0,0,0,.5)]" role="radiogroup" aria-label="Kind">
            {(["all", "image", "audio"] as const).map((k) => (
              <button key={k} role="radio" aria-checked={kind === k} onClick={() => setKind(k)} className={`min-h-9 flex-1 rounded-xl px-3 text-xs font-black ${kind === k ? "bg-green text-ink" : "text-muted"}`}>
                {k === "all" ? "All" : k === "image" ? "Images" : "Sounds"} {list.data && <span className="opacity-70">{k === "all" ? list.data.length : list.data.filter((a) => a.kind === k).length}</span>}
              </button>
            ))}
          </div>
        </div>
        {list.error !== undefined && !list.data ? (
          <Unavailable error={list.error} what="Uploads" onRetry={list.reload} />
        ) : !list.data ? (
          <Spinner />
        ) : shown.length === 0 ? (
          <EmptyState icon="sparkle" title={list.data.length ? "Nothing matches" : "The library is empty"}>
            {list.data.length ? "Try another search." : "Drop the first files above. Built-in art under /assets stays available either way."}
          </EmptyState>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
            {shown.map((a) => (
              <li key={a.id} className="flex flex-col overflow-hidden rounded-2xl bg-ink-deep/70 shadow-[0_0_0_1.5px_rgba(255,255,255,.12)]">
                {a.kind === "image" ? (
                  <a href={assetSrc(a.url)} target="_blank" rel="noreferrer" className="block bg-[repeating-conic-gradient(#1a2142_0_25%,#141a3d_0_50%)] bg-[length:18px_18px]">
                    <Art url={a.url} alt={a.originalName} className="aspect-square w-full" fit="contain" />
                  </a>
                ) : (
                  <div className="flex aspect-square flex-col items-center justify-center gap-2 bg-ink-soft/40 p-2">
                    <Icon name="music" size={40} className="text-yellow" />
                    <audio controls preload="none" src={assetSrc(a.url)} className="h-8 w-full" aria-label={`Play ${a.originalName}`} />
                  </div>
                )}
                <div className="flex flex-1 flex-col p-2.5">
                  <div className="truncate text-sm font-black" title={a.originalName}>
                    {a.originalName}
                  </div>
                  <div className="text-[10px] font-bold text-muted">
                    {a.contentType} · {fmtBytes(a.bytes)}
                  </div>
                  <div className="truncate text-[10px] font-bold text-muted" title={`${a.uploadedBy ?? ""} ${a.uploadedAt}`}>
                    {fmtTime(a.uploadedAt)}
                    {a.uploadedBy ? ` · ${a.uploadedBy}` : ""}
                  </div>
                  <code className="mt-1 truncate rounded bg-black/30 px-1.5 py-0.5 text-[10px] text-cream/80" title={a.url}>
                    {a.url}
                  </code>
                  <div className="mt-2 grid grid-cols-[1fr_auto_auto] gap-1.5">
                    <button className="btn3d dark sm !min-h-9 !px-2 !text-xs" onClick={() => copy(a, false)} title="Copy the /uploads path (what the catalog stores)">
                      <Glyph name="copy" size={13} /> Copy URL
                    </button>
                    <button className="icon-btn !h-9 !w-9" onClick={() => copy(a, true)} aria-label="Copy full link" title="Copy full link">
                      <Icon name="link" size={15} />
                    </button>
                    <button className="icon-btn !h-9 !w-9 !bg-gradient-to-b !from-coral !to-coral-deep" onClick={() => remove(a)} disabled={deleting === a.id} aria-label={`Delete ${a.originalName}`} title="Delete">
                      <Glyph name="trash" size={15} />
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
