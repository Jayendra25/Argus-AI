"use client";

import { useMemo, useState, type FormEvent } from "react";
import {
  Ellipsis,
  MessageSquare,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { BrandMark } from "@/components/chat/brand-mark";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { groupConversationsByDate } from "@/lib/client/format";
import { cn } from "@/lib/utils";
import { MAX_TITLE_LENGTH, type ConversationSummary } from "@/types/chat";

export interface SidebarProps {
  conversations: ConversationSummary[];
  loading: boolean;
  activeId: string | null;
  /** True while a response is streaming; navigation and mutations pause. */
  disabled: boolean;
  onNewChat: () => void;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
  /** Present on mobile: closes the sheet. */
  onClose?: () => void;
}

export function Sidebar({
  conversations,
  loading,
  activeId,
  disabled,
  onNewChat,
  onSelect,
  onRename,
  onDelete,
  onClose,
}: SidebarProps) {
  const [renameTarget, setRenameTarget] = useState<ConversationSummary | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ConversationSummary | null>(null);

  // Empty conversations (e.g. a freshly cleared chat) stay out of the history
  // until they contain at least one message.
  const visibleConversations = useMemo(
    () => conversations.filter((conversation) => conversation.messageCount > 0),
    [conversations],
  );

  const groups = useMemo(
    () => groupConversationsByDate(visibleConversations),
    [visibleConversations],
  );

  const openRename = (conversation: ConversationSummary) => {
    setRenameValue(conversation.title);
    setRenameTarget(conversation);
  };

  const handleRenameSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!renameTarget || renaming) return;
    const trimmed = renameValue.trim();
    if (!trimmed) return;
    setRenaming(true);
    const ok = await onRename(renameTarget.id, trimmed);
    setRenaming(false);
    if (ok) setRenameTarget(null);
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-sidebar text-sidebar-foreground">
      {/* Brand */}
      <div className="flex items-center gap-2.5 px-4 pb-4 pt-4">
        <BrandMark size="md" />
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold leading-tight tracking-tight text-foreground">
            Argus
          </p>
          <p className="mt-0.5 text-[11px] leading-tight text-muted-foreground/75">
            Research, with sources.
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close conversation history"
            className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/25"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* New chat */}
      <div className="px-3">
        <button
          type="button"
          onClick={onNewChat}
          disabled={disabled}
          title={disabled ? "Stop the current response first" : "Start a new chat (⌘K)"}
          className="flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-white/[0.09] bg-white/[0.045] text-[13.5px] font-medium text-foreground transition-all duration-150 hover:border-white/[0.16] hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/25 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Plus className="size-4" aria-hidden="true" />
          New chat
          <kbd className="ml-1 hidden rounded-md border border-white/[0.09] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] font-normal text-muted-foreground/80 sm:inline">
            ⌘K
          </kbd>
        </button>
      </div>

      {/* History */}
      <nav
        aria-label="Conversation history"
        className="scrollbar-thin mt-2 min-h-0 flex-1 overflow-y-auto px-3 pb-4 pt-2"
      >
        {loading ? (
          <SidebarSkeleton />
        ) : groups.length === 0 ? (
          <div className="mx-1 mt-6 rounded-2xl border border-dashed border-white/[0.08] px-4 py-6 text-center">
            <MessageSquare
              className="mx-auto size-4 text-muted-foreground/50"
              aria-hidden="true"
            />
            <p className="mt-2 text-[12.5px] font-medium text-foreground/80">
              No conversations yet
            </p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground/65">
              Ask your first question and it will show up here.
            </p>
          </div>
        ) : (
          <div className="space-y-5">
            {groups.map((group) => (
              <div key={group.label}>
                <p className="px-2.5 pb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.13em] text-muted-foreground/55">
                  {group.label}
                </p>
                <ul className="space-y-0.5">
                  {group.items.map((conversation) => {
                    const isActive = conversation.id === activeId;
                    return (
                      <li
                        key={conversation.id}
                        className={cn(
                          "group relative flex items-center rounded-xl transition-colors duration-150",
                          isActive ? "bg-white/[0.075]" : "hover:bg-white/[0.045]",
                        )}
                      >
                        {isActive && (
                          <span
                            className="absolute left-0 top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-full bg-brand"
                            aria-hidden="true"
                          />
                        )}
                        <button
                          type="button"
                          onClick={() => onSelect(conversation.id)}
                          disabled={disabled}
                          aria-current={isActive ? "page" : undefined}
                          title={conversation.title}
                          className={cn(
                            "flex min-w-0 flex-1 items-center gap-2.5 rounded-xl py-2 pl-3 pr-1 text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/20 disabled:cursor-not-allowed",
                            isActive
                              ? "text-foreground"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          <MessageSquare
                            className={cn(
                              "size-3.5 shrink-0",
                              isActive ? "text-brand" : "opacity-45",
                            )}
                            aria-hidden="true"
                          />
                          <span className="truncate">{conversation.title}</span>
                        </button>

                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button
                              type="button"
                              disabled={disabled}
                              aria-label={`Options for ${conversation.title}`}
                              className="mr-1 inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground/70 opacity-0 transition-all hover:bg-white/[0.08] hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/25 data-[state=open]:opacity-100 disabled:cursor-not-allowed disabled:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 max-md:opacity-100"
                            >
                              <Ellipsis className="size-4" aria-hidden="true" />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-40">
                            <DropdownMenuItem
                              onSelect={() => openRename(conversation)}
                              className="gap-2 px-2 py-1.5"
                            >
                              <Pencil className="size-3.5" aria-hidden="true" />
                              Rename
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              variant="destructive"
                              onSelect={() => setDeleteTarget(conversation)}
                              className="gap-2 px-2 py-1.5"
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                              Delete
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}
      </nav>

      {/* Footer */}
      <div className="flex items-center gap-2 border-t border-sidebar-border px-4 py-3 text-[11px] leading-tight text-muted-foreground/65">
        <ShieldCheck className="size-3.5 shrink-0 opacity-80" aria-hidden="true" />
        <span>Chats are saved locally. Your API keys never reach the browser.</span>
      </div>

      {/* Rename dialog */}
      <Dialog
        open={renameTarget !== null}
        onOpenChange={(open) => {
          if (!open && !renaming) setRenameTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <form onSubmit={handleRenameSubmit}>
            <DialogHeader>
              <DialogTitle>Rename conversation</DialogTitle>
              <DialogDescription>
                Choose a short, descriptive title for this chat.
              </DialogDescription>
            </DialogHeader>
            <div className="my-4">
              <label htmlFor="rename-title" className="sr-only">
                Conversation title
              </label>
              <input
                id="rename-title"
                value={renameValue}
                onChange={(event) => setRenameValue(event.target.value)}
                onFocus={(event) => event.currentTarget.select()}
                maxLength={MAX_TITLE_LENGTH}
                autoComplete="off"
                placeholder="Conversation title"
                className="h-10 w-full rounded-xl border border-white/[0.1] bg-white/[0.035] px-3 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground/60 focus:border-brand/45 focus:ring-2 focus:ring-brand/15"
                autoFocus
              />
              <p className="mt-1.5 text-right text-[11px] text-muted-foreground/60">
                {renameValue.trim().length} / {MAX_TITLE_LENGTH}
              </p>
            </div>
            <DialogFooter>
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                disabled={renaming}
                className="inline-flex h-9 items-center justify-center rounded-lg border border-white/[0.1] bg-transparent px-3.5 text-[13px] font-medium text-foreground transition-colors hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/25 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={renaming || renameValue.trim().length === 0}
                className="inline-flex h-9 items-center justify-center rounded-lg bg-primary px-3.5 text-[13px] font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {renaming ? "Saving…" : "Save"}
              </button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete conversation?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget ? (
                <>
                  <span className="font-medium text-foreground/85">
                    &ldquo;{deleteTarget.title}&rdquo;
                  </span>{" "}
                  and all of its messages and sources will be permanently removed. This cannot
                  be undone.
                </>
              ) : (
                "This conversation and all of its messages will be permanently removed."
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              className="bg-red-500/90 text-white hover:bg-red-500 dark:bg-red-500/90 dark:hover:bg-red-500"
              onClick={() => {
                if (deleteTarget) void onDelete(deleteTarget.id);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function SidebarSkeleton() {
  return (
    <div className="space-y-2 px-1.5 pt-2" aria-hidden="true">
      <Skeleton className="h-3 w-16 bg-white/[0.05]" />
      {[100, 82, 64].map((width, index) => (
        <div key={index} className="flex items-center gap-2.5 py-1.5">
          <Skeleton className="size-3.5 rounded bg-white/[0.05]" />
          <Skeleton className="h-3.5 rounded bg-white/[0.05]" style={{ width: `${width}%` }} />
        </div>
      ))}
    </div>
  );
}
