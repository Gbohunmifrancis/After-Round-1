"use client";

import { useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { ACCEPTED_UPLOADS, admin, assetSrc, uploadAsset, type UploadedAssetView } from "@/lib/admin";
import { Art, EmptyState, ErrorNote, Glyph, Spinner, fmtBytes, useAdminData } from "./ui";

type Kind = "image" | "audio";

/** Upload one file inline, with progress. */
export function InlineUpload({ kind, onUploaded, label }: { kind: Kind; onUploaded: (a: UploadedAssetView) => void; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<unknown>(null);
  async function pick(file: File | undefined) {
    if (!file) return;
    setError(null);
    setProgress(0);
    try {
      const a = await uploadAsset(file, setProgress);
      onUploaded(a);
    } catch (e) {
      setError(e);
    } finally {
      setProgress(null);
      if (input.current) input.current.value = "";
    }
  }
  return (
    <div className="min-w-0">
      <input ref={input} type="file" className="sr-only" accept={kind === "image" ? "image/png,image/jpeg,image/webp,image/gif" : ACCEPTED_UPLOADS.accept} onChange={(e) => pick(e.target.files?.[0])} tabIndex={-1} aria-hidden />
      <button type="button" className="btn3d yellow sm w-full" disabled={progress !== null} onClick={() => input.current?.click()}>
        <Glyph name="upload" size={16} /> {progress !== null ? `${Math.round(progress * 100)}%` : (label ?? "Upload")}
      </button>
      {progress !== null && (
        <div className="xpbar mt-1.5">
          <span style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      )}
      {error !== null && (
        <div className="mt-2">
          <ErrorNote error={error} />
        </div>
      )}
    </div>
  );
}

export function AssetPicker({ open, onClose, kind, onPick }: { open: boolean; onClose: () => void; kind: Kind; onPick: (url: string) => void }) {
  return (
    <Modal open={open} onClose={onClose} title={<h2 className="title-3d text-2xl">{kind === "image" ? "Pick art" : "Pick a sound"}</h2>}>
      {open && <PickerBody kind={kind} onPick={onPick} />}
    </Modal>
  );
}

function PickerBody({ kind, onPick }: { kind: Kind; onPick: (url: string) => void }) {
  const list = useAdminData(() => admin.assets(kind), `assets-${kind}`);
  return (
    <div>
      <InlineUpload kind={kind} label={kind === "image" ? "Upload new art" : "Upload new sound"} onUploaded={(a) => onPick(a.url)} />
      <div className="mt-3">
        {list.error !== undefined && <ErrorNote error={list.error} onRetry={list.reload} />}
        {!list.data && list.loading ? (
          <Spinner />
        ) : list.data?.length === 0 ? (
          <EmptyState icon={kind === "image" ? "sparkle" : "sound"} title="Nothing uploaded yet">
            Upload above, or on the Uploads screen.
          </EmptyState>
        ) : kind === "image" ? (
          <ul className="grid grid-cols-3 gap-2">
            {list.data?.map((a) => (
              <li key={a.id}>
                <button type="button" onClick={() => onPick(a.url)} className="group block w-full overflow-hidden rounded-xl bg-ink-deep/70 shadow-[0_0_0_1.5px_rgba(255,255,255,.12)] hover:shadow-[0_0_0_3px_var(--color-green-glow)]" title={a.originalName}>
                  <Art url={a.url} alt={a.originalName} className="aspect-square w-full" fit="contain" />
                  <span className="block truncate px-1.5 py-1 text-[10px] font-bold text-muted group-hover:text-soft">{a.originalName}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="space-y-2">
            {list.data?.map((a) => (
              <li key={a.id} className="rounded-xl bg-ink-deep/70 p-2">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-xs font-black">{a.originalName}</span>
                  <span className="shrink-0 text-[10px] font-bold text-muted">{fmtBytes(a.bytes)}</span>
                </div>
                <audio controls preload="none" src={assetSrc(a.url)} className="h-9 w-full" />
                <button type="button" className="btn3d sm mt-2 w-full" onClick={() => onPick(a.url)}>
                  <Icon name="check" size={14} /> Use this sound
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Main art / sound field: preview, pick from uploads, upload inline, or type a built-in /assets path. */
export function ArtField({ value, onChange, kind, invalid, id }: { value: string; onChange: (v: string) => void; kind: Kind; invalid?: boolean; id?: string }) {
  const [picking, setPicking] = useState(false);
  return (
    <div className="rounded-2xl bg-ink-deep/50 p-3">
      <div className="flex gap-3">
        {kind === "image" ? (
          <div className="h-28 w-28 shrink-0 overflow-hidden rounded-xl bg-ink-deep shadow-[inset_0_2px_6px_rgba(0,0,0,.6),0_0_0_1.5px_rgba(255,255,255,.1)]">
            <Art url={value || null} alt="Preview" className="h-full w-full" fit="contain" />
          </div>
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          {kind === "audio" &&
            (value ? (
              <audio controls preload="none" src={assetSrc(value)} className="h-10 w-full" aria-label="Sound preview" />
            ) : (
              <p className="rounded-xl bg-ink-deep/70 px-3 py-2.5 text-xs font-bold text-muted">No sound chosen yet. Until one is, the game keeps its built-in sound.</p>
            ))}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn3d dark sm" onClick={() => setPicking(true)}>
              <Icon name="grid" size={15} /> Uploads
            </button>
            <InlineUpload kind={kind} onUploaded={(a) => onChange(a.url)} />
          </div>
          <input id={id} className={`field !h-10 !rounded-xl font-mono !text-xs ${invalid ? "invalid" : ""}`} value={value} onChange={(e) => onChange(e.target.value.trim())} placeholder="/uploads/… or /assets/…" spellCheck={false} />
        </div>
      </div>
      <AssetPicker
        open={picking}
        onClose={() => setPicking(false)}
        kind={kind}
        onPick={(url) => {
          onChange(url);
          setPicking(false);
        }}
      />
    </div>
  );
}
