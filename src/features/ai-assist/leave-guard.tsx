import {
  makeAutoObservable,
  reaction,
  when,
  type IReactionDisposer,
} from "mobx";
import { observer } from "mobx-react-lite";
import { useEffect } from "react";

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
import { useStore } from "~/features/visualizer/hooks/use-store";

export const LEFT_WORKSPACE_REASON =
  "Cancelled because you left this workspace.";
export const WORKSPACE_CHANGED_REASON =
  "Cancelled because the workspace changed.";

/**
 * Asks before the user leaves a workspace while AI assist is answering a
 * question about it: the answer (a query draft, node names, a check against
 * the schema) belongs to that workspace. The user either cancels the
 * question and leaves, or stays; if the answer arrives while they decide,
 * they leave without losing it.
 */
class LeaveGuard {
  pending: { question: string; resolve: (leave: boolean) => void } | null =
    null;
  private settled: IReactionDisposer | null = null;

  constructor() {
    makeAutoObservable<this, "settled">(this, { settled: false });
  }

  /** Resolves true when it is fine to leave the current workspace. */
  confirm(): Promise<boolean> {
    // A question being answered, or a plan being carried out.
    const busy = conversation.busyWith;
    if (!busy) return Promise.resolve(true);
    this.finish(false);
    return new Promise((resolve) => {
      this.pending = { question: busy.question, resolve };
      this.settled = when(
        () => conversation.busyWith === null,
        () => this.finish(true)
      );
    });
  }

  /** The user's choice in the dialog. */
  answer(leave: boolean) {
    if (leave) conversation.cancel(undefined, LEFT_WORKSPACE_REASON);
    this.finish(leave);
  }

  private finish(leave: boolean) {
    this.settled?.();
    this.settled = null;
    const pending = this.pending;
    this.pending = null;
    pending?.resolve(leave);
  }
}

export const leaveGuard = new LeaveGuard();

/**
 * The dialog, and the two hooks into the visualizer: the store asks the
 * guard before switching, importing or deleting the current workspace, and
 * a switch that bypasses it (Kuzu recovering from a failed database)
 * cancels the question instead.
 */
const LeaveWorkspaceDialog = observer(() => {
  const store = useStore();
  const pending = leaveGuard.pending;

  useEffect(() => {
    store.setLeaveGuard(() => leaveGuard.confirm());
    const dispose = reaction(
      () => store.database?.name,
      (name) => {
        const busy = conversation.busyWith;
        if (busy && busy.database !== name) {
          conversation.cancel(undefined, WORKSPACE_CHANGED_REASON);
        }
      }
    );
    return () => {
      store.setLeaveGuard(null);
      dispose();
    };
  }, [store]);

  return (
    <AlertDialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open) leaveGuard.answer(false);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>AI assist is still answering</AlertDialogTitle>
          <AlertDialogDescription>
            {`"${pending?.question ?? ""}" is about this workspace. Leaving cancels it. If the answer arrives first, you leave with it kept.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => leaveGuard.answer(false)}>
            Stay and wait
          </AlertDialogCancel>
          <AlertDialogAction onClick={() => leaveGuard.answer(true)}>
            Cancel the question and leave
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
});

export default LeaveWorkspaceDialog;
