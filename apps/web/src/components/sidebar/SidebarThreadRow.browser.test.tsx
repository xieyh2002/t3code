import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { makeThreadFixture } from "../../test-fixtures";
import { SidebarThreadRow } from "./SidebarThreadRow";
import { resolveSidebarRowLayout } from "./sidebarRowLayout";

const noop = () => {};

it("compacts folder rows and preserves the top-level and outline spacing", async () => {
  const thread = makeThreadFixture();
  await using screen = await render(
    <ul>
      {(["folder", "slim", "outline", "folder-multiline"] as const).map((variant) => (
        <SidebarThreadRow
          key={variant}
          variant={variant}
          preview
          thread={thread}
          layout={resolveSidebarRowLayout(DEFAULT_CLIENT_SETTINGS.sidebarRowLayout)}
          variantAction="settle"
          settlementSupported
          snoozeSupported
          pinningSupported
          multiplePullRequestsSupported={false}
          isPinned={false}
          dropVerb={null}
          dragOverPinned={false}
          sweepAction={null}
          snoozeWakeLabelText={null}
          wokeAt={null}
          isActive={false}
          isRouteThread={false}
          readOpensPullRequestsInRightPanel={() => false}
          jumpLabel={null}
          environmentLabel={null}
          environmentMachine="server"
          project={null}
          projectDisplayName={null}
          providerEntryByInstanceId={new Map()}
          timestampFormat="locale"
          onThreadClick={noop}
          onThreadActivate={noop}
          onStartRename={noop}
          onRenameTitleChange={noop}
          onCommitRename={noop}
          onCancelRename={noop}
          isRenaming={false}
          renamingTitle=""
          onContextMenu={noop}
          onSettle={noop}
          onActionSweepStart={noop}
          onUnsettle={noop}
          onSnooze={noop}
          onUnsnooze={noop}
          onUnpin={noop}
          onAcknowledgeWoke={noop}
        />
      ))}
    </ul>,
  );

  const folder = screen.getByTestId("sidebar-row-folder").first();
  const topLevel = screen.getByTestId("sidebar-row-slim");
  const outline = screen.getByTestId("sidebar-row-outline");
  const multiline = screen.getByTestId("sidebar-row-folder").last();

  await expect.element(folder).toHaveClass("ps-7", "gap-x-[.3rem]");
  await expect.element(multiline).toHaveClass("ps-7", "gap-x-[.3rem]");
  expect(getComputedStyle(folder.element()).columnGap).toBe("4.8px");
  expect(getComputedStyle(multiline.element().firstElementChild!).columnGap).toBe("4.8px");
  expect(folder.element().querySelector(".ml-auto.min-w-8")).toBeNull();
  expect(multiline.element().querySelector(".ml-auto.min-w-8")).toBeNull();

  await expect.element(topLevel).toHaveClass("gap-2.5");
  await expect.element(topLevel).not.toHaveClass("ps-7");
  expect(topLevel.element().querySelector(".ml-auto.min-w-8")).not.toBeNull();
  await expect.element(outline).toHaveClass("ps-3", "flex-col");
  await expect.element(outline).not.toHaveClass("ps-7");
  expect(outline.element().querySelector(".ml-auto.min-w-8")).toBeNull();
});
