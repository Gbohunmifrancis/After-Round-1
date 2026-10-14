"use client";

import { useState } from "react";
import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/Icon";
import { admin, type FeedbackItem } from "@/lib/admin";
import { EmptyState, PageHeader, Segmented, Spinner, Unavailable, fmtTime, timeAgo, useAdminData } from "../_components/ui";

import { palette } from "@/lib/palette";
const KIND: Record<FeedbackItem["kind"], { label: string; color: string }> = {
  idea: { label: "💡 Idea", color: palette.greenGlow },
  bug: { label: "🐞 Bug", color: palette.coral },
  other: { label: "💬 Other", color: palette.muted },
};

const PLATFORM: Record<string, string> = { web: "Web", app: "Android app", lagos: "Lagos Life" };

/** Players' feedback from the menu: ideas, bugs and anything else, newest first. Mark each one read once handled. */
export default function FeedbackPage() {
  const [show, setShow] = useState<"unread" | "all">("unread");
  const data = useAdminData(() => admin.feedback(show === "unread"), `feedback-${show}`);
  const [busy, setBusy] = useState<string | null>(null);

  async function mark(f: FeedbackItem, read: boolean) {
    setBusy(f.id);
    try {
      await admin.markFeedback(f.id, read);
      data.reload();
    } finally {
      setBusy(null);
    }
  }

  const items = data.data?.items ?? [];
  return (
    <div>
      <PageHeader
        eyebrow="Feedback"
        title="What players tell you"
        sub={`From the menu's Feedback on the web, the app and Lagos Life.${data.data ? ` ${data.data.unread} unread.` : ""}`}
        right={
          <button className="btn3d dark sm" onClick={data.reload}>
            <Icon name="refresh" size={16} /> Refresh
          </button>
        }
      />
      <div className="mb-3">
        <Segmented
          label="Show"
          value={show}
          onChange={setShow}
          options={[
            { value: "unread", label: "Unread" },
            { value: "all", label: "All" },
          ]}
        />
      </div>

      {data.error !== undefined && !data.data ? (
        <Unavailable error={data.error} what="feedback" onRetry={data.reload} />
      ) : !data.data ? (
        <Spinner />
      ) : items.length === 0 ? (
        <EmptyState title={show === "unread" ? "All caught up" : "No feedback yet"}>{show === "unread" ? "Nothing new from players." : "Players' notes will show up here."}</EmptyState>
      ) : (
        <ul className="space-y-2">
          {items.map((f) => (
            <li key={f.id} className={`panel flat p-3 ${f.readAt ? "opacity-70" : ""}`}>
              <div className="flex items-center gap-2">
                <Avatar id={f.avatarId} name={f.displayName} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-black">
                    {f.displayName} {f.username && <span className="font-bold text-muted">@{f.username}</span>}
                  </div>
                  <div className="text-[11px] font-bold text-muted" title={fmtTime(f.createdAt)}>
                    {timeAgo(f.createdAt)} · {PLATFORM[f.platform] ?? f.platform}
                    {f.page ? ` · ${f.page}` : ""}
                  </div>
                </div>
                <span className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-black text-ink" style={{ background: KIND[f.kind]?.color ?? palette.muted }}>
                  {KIND[f.kind]?.label ?? f.kind}
                </span>
              </div>
              <p className="mt-2 whitespace-pre-wrap break-words text-sm font-bold text-cream/90">{f.message}</p>
              <div className="mt-2 flex justify-end">
                <button className="btn3d dark sm" disabled={busy === f.id} onClick={() => void mark(f, !f.readAt)}>
                  <Icon name="check" size={14} /> {f.readAt ? "Mark unread" : "Mark read"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
