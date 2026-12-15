import {
  AuthFilesystemReadScope,
  type EnvironmentId,
  type ReviewDiffPreviewInput,
} from "@t3tools/contracts";
import { T, useMessages } from "gt-react";

import { useEnvironmentQuery } from "~/state/query";
import { reviewEnvironment } from "~/state/review";
import { useEnvironmentScope } from "~/state/session";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";

function IncompleteFileListNotice() {
  return (
    <p role="alert">
      <T>
        Could not collect the full file list. Inspect this worktree directly to verify all changes.
      </T>
    </p>
  );
}

export function SwarmWorktreeDiff({
  environmentId,
  input,
  onClose,
}: {
  environmentId: EnvironmentId;
  input: ReviewDiffPreviewInput;
  onClose: () => void;
}) {
  const canRead = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const m = useMessages();
  const query = useEnvironmentQuery(
    canRead ? reviewEnvironment.diffPreview({ environmentId, input }) : null,
    m,
  );
  const sources = query.data?.sources ?? [];
  const branch =
    input.baseRef != null && input.baseRef !== "HEAD"
      ? sources.find((entry) => entry.kind === "branch-range" && entry.mergeBase !== undefined)
      : undefined;
  const source = branch ?? sources.find((entry) => entry.kind === "working-tree");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T>Worktree changes</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          {!canRead ? (
            <p role="alert">
              <T>File read access is required to view changes.</T>
            </p>
          ) : query.error !== null ? (
            <p role="alert" className="wrap-anywhere text-destructive">
              {query.error}
            </p>
          ) : query.data === null ? (
            <p role="status">
              <T>Loading changes…</T>
            </p>
          ) : source === undefined ? (
            <IncompleteFileListNotice />
          ) : source.files !== undefined &&
            source.files.length === 0 &&
            !source.diff &&
            !source.truncated ? (
            <p>
              <T>No changes</T>
            </p>
          ) : (
            <section className="grid min-w-0 gap-2">
              <h3 className="font-medium">
                {source.kind === "working-tree" ? <T>Uncommitted</T> : <T>Branch changes</T>}
              </h3>
              {source.files === undefined ? (
                <IncompleteFileListNotice />
              ) : source.files.length ? (
                <ul className="max-h-40 overflow-auto text-xs">
                  {source.files.map((file) => (
                    <li key={file.path} className="flex justify-between gap-2 py-1">
                      <span className="font-mono wrap-anywhere">{file.path}</span>
                      <span className="shrink-0 tabular-nums">
                        <span className="text-success-foreground">+{file.additions}</span>{" "}
                        <span className="text-destructive">−{file.deletions}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {source.diff ? (
                <pre className="max-h-60 overflow-auto rounded-md border border-border p-2 text-xs">
                  {source.diff}
                </pre>
              ) : null}
              {source.truncated ? (
                <p>
                  <T>The patch was truncated.</T>
                </p>
              ) : null}
            </section>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
