import { History, Trash2 } from "lucide-react";
import { observer } from "mobx-react-lite";
import { useState } from "react";
import { toast } from "sonner";

import { conversation } from "./conversation-store";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import { cn } from "~/lib/utils";

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

/**
 * The saved conversations of this workspace, behind a button in the AI tab
 * header: open one to continue it, delete one, or delete them all.
 * Conversations are saved in this browser only, for persistent workspaces.
 */
const HistoryButton = observer(
  ({
    database,
    persistent,
    onOpen,
  }: {
    database: string;
    persistent: boolean;
    /** Called when a saved conversation is opened in place of the current one. */
    onOpen?: () => void;
  }) => {
    const [open, setOpen] = useState(false);
    const [confirmClear, setConfirmClear] = useState(false);
    const saved = conversation.savedConversations(database);
    const current = conversation.conversationIds[database];
    const busy = conversation.isBusy();

    return (
      <>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              title="Conversation history"
              aria-label="Conversation history"
            >
              <History className="size-4" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-80 space-y-3 text-xs">
            <p className="text-sm font-medium text-typography-primary">
              Conversations
            </p>
            {!persistent ? (
              <p className="text-typography-secondary">
                This workspace is in memory, so its conversation is not saved
                and ends when the page is closed.
              </p>
            ) : saved.length === 0 ? (
              <p className="text-typography-secondary">
                No saved conversations yet.
              </p>
            ) : (
              <ul className="max-h-72 space-y-0.5 overflow-y-auto">
                {saved.map((item) => (
                  <li key={item.id} className="group flex items-center gap-1">
                    <button
                      type="button"
                      className={cn(
                        "min-w-0 flex-1 rounded-md px-2 py-1.5 text-left hover:bg-neutral-low disabled:cursor-not-allowed disabled:opacity-60",
                        item.id === current && "bg-neutral-low"
                      )}
                      disabled={busy || item.id === current}
                      onClick={() => {
                        void conversation.openConversation(database, item.id);
                        onOpen?.();
                        setOpen(false);
                      }}
                    >
                      <span className="block truncate text-typography-primary">
                        {item.title}
                      </span>
                      <span className="text-typography-tertiary">
                        {when(item.updatedAt)} · {item.turns}{" "}
                        {item.turns === 1 ? "question" : "questions"}
                        {item.id === current ? " · open" : ""}
                      </span>
                    </button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7 shrink-0 opacity-60 group-hover:opacity-100 focus-visible:opacity-100"
                      title="Delete this conversation"
                      aria-label={`Delete conversation "${item.title}"`}
                      disabled={busy && item.id === current}
                      onClick={() => {
                        void conversation.deleteConversation(database, item.id);
                        toast.success("Conversation deleted.");
                      }}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-typography-tertiary">
              Saved in this browser only, for persistent workspaces. Deleting a
              workspace deletes its conversations.
            </p>
            {persistent && saved.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="gap-1"
                disabled={busy}
                onClick={() => {
                  setOpen(false);
                  setConfirmClear(true);
                }}
              >
                <Trash2 className="size-3.5" />
                Delete all conversations
              </Button>
            )}
          </PopoverContent>
        </Popover>
        <AlertDialog open={confirmClear} onOpenChange={setConfirmClear}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete all conversations?</AlertDialogTitle>
              <AlertDialogDescription>
                Every saved AI assist conversation, in every workspace, is
                removed from this browser. This cannot be undone. Your
                workspaces and usage records are not affected.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep them</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  void conversation.clearAllHistory();
                  toast.success("All conversations deleted.");
                }}
              >
                Delete all
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </>
    );
  }
);

export default HistoryButton;
