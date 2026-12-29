import type { ConversationSummary } from "@/types/chat";

export interface ConversationGroup {
  label: string;
  items: ConversationSummary[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfLocalDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Group sidebar conversations into Today / Yesterday / Previous 7 days / Older. */
export function groupConversationsByDate(
  conversations: ConversationSummary[],
  now?: Date,
): ConversationGroup[] {
  // Nothing to group yet: avoid reading the clock during the server prerender.
  if (conversations.length === 0) return [];
  const today = startOfLocalDay(now ?? new Date());
  const groups: ConversationGroup[] = [
    { label: "Today", items: [] },
    { label: "Yesterday", items: [] },
    { label: "Previous 7 days", items: [] },
    { label: "Older", items: [] },
  ];

  for (const conversation of conversations) {
    const time = new Date(conversation.updatedAt).getTime();
    if (Number.isNaN(time)) {
      groups[3].items.push(conversation);
      continue;
    }

    const dayDiff = Math.round((today - startOfLocalDay(new Date(time))) / DAY_MS);
    if (dayDiff <= 0) groups[0].items.push(conversation);
    else if (dayDiff === 1) groups[1].items.push(conversation);
    else if (dayDiff < 7) groups[2].items.push(conversation);
    else groups[3].items.push(conversation);
  }

  return groups.filter((group) => group.items.length > 0);
}

/** Short local date + time label used in tooltips. */
export function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

/** Compact local time label ("3:42 PM") for message headers. */
export function formatClockTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}
