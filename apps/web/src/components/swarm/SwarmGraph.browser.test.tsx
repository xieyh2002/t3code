import "~/index.css";

import { SwarmId, SwarmMemberId, type SwarmSnapshot } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { act, fakeTimers, render, type Screen } from "../../../test/render";
import { SwarmGraph } from "./SwarmGraph";
import { member, message, snapshot } from "./swarm.test-fixtures";

const reviewer = {
  ...member,
  id: SwarmMemberId.make("member-2"),
  name: "reviewer",
  status: "waiting",
} as const;
const messages = [
  { ...message(41), sender: "coordinator", mentions: ["builder", "reviewer"] },
  {
    ...message(43),
    sender: "builder",
    memberId: member.id,
    mentions: ["coordinator"],
    createdAt: DateTime.makeUnsafe("2026-01-01T00:00:02Z"),
  },
  {
    ...message(44),
    sender: "system",
    kind: "system",
    createdAt: DateTime.makeUnsafe("2026-01-01T00:00:07Z"),
  },
] satisfies SwarmSnapshot["messages"];
const replay: SwarmSnapshot = {
  ...snapshot,
  overview: {
    ...snapshot.overview,
    groups: [
      { id: "implement", title: "Implementation", owner: member.name, status: "done" },
      { id: "ship", title: "Release", owner: member.name, status: "blocked" },
    ],
  },
  members: [member, reviewer],
  messages,
  nextSeq: 45,
};

function nodeList(screen: Screen) {
  return screen.getByRole("list", { name: "Graph nodes" });
}

function button(screen: Screen, name: string) {
  return screen.getByRole("button", { name, exact: true });
}

function position(screen: Screen) {
  return screen.container.querySelector("[data-playback-position]")?.textContent;
}

function routes(screen: Screen, tone?: string) {
  return Array.from(
    screen.container.querySelectorAll(
      tone === undefined ? "path[data-edge-kind=route]" : `path[data-edge-tone="${tone}"]`,
    ),
  );
}

function memberBee(screen: Screen) {
  const bee = screen.container.querySelector(`[data-node-key="member:${member.id}"] svg`);
  expect(bee).toHaveAttribute("shape-rendering", "crispEdges");
  expect(bee?.querySelector("path")).toBeInTheDocument();
  return bee;
}

async function press(screen: Screen, name: string) {
  const element = button(screen, name).element();
  expect(element).toBeInstanceOf(HTMLButtonElement);
  if (element instanceof HTMLButtonElement) await act(() => element.click());
}

async function advance(ms: number) {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

it("切图保留帧、倍速和选中成员，历史像素蜂省略状态角点", async () => {
  await using screen = await render(<SwarmGraph snapshot={replay} />);
  expect(position(screen)).toBe("Following #44");
  expect(memberBee(screen)?.querySelector('path[d^="m12 1h2v1"]')).toBeInTheDocument();
  expect(screen.container.querySelectorAll(`[data-node-key="member:${member.id}"]`)).toHaveLength(
    1,
  );
  await button(screen, "Jump to start").click();
  await button(screen, "2x").click();
  const memberButton = nodeList(screen).getByRole("button", { name: "@builder", exact: true });
  await memberButton.click();
  expect(memberBee(screen)?.querySelector('path[d^="m12 1h2v1"]')).toBeNull();
  const detail = screen.getByRole("region", { name: "@builder" });
  await expect.element(detail.getByText("Done 1 / 2")).toBeVisible();
  await expect.element(detail.getByText("Implementation · Done")).toBeVisible();
  await expect.element(detail.getByText("Release · Blocked")).toBeVisible();

  await button(screen, "Mentions").click();
  await expect.element(memberButton).toHaveAttribute("aria-pressed", "true");
  await expect.element(button(screen, "2x")).toHaveAttribute("aria-pressed", "true");
  expect(position(screen)).toBe("Paused #41");
  expect(memberBee(screen)?.querySelector('path[d^="m12 1h2v1"]')).toBeNull();
  await button(screen, "Hive").click();
  await expect.element(memberButton).toHaveAttribute("aria-pressed", "true");

  using _timers = fakeTimers();
  await press(screen, "Play");
  expect(position(screen)).toBe("Playing #41");
  expect(memberBee(screen)?.querySelector('path[d^="m12 1h2v1"]')).toBeNull();
  await press(screen, "Live");
  expect(position(screen)).toBe("Following #44");
  expect(memberBee(screen)?.querySelector('path[d^="m12 1h2v1"]')).toBeInTheDocument();
});

it("步进和范围控件按 #41、#43、#44 定位且回退不泄露后续路由", async () => {
  await using screen = await render(<SwarmGraph snapshot={replay} />);
  await button(screen, "Mentions").click();
  await expect.element(screen.getByText("3 messages", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Duration 0:07")).toBeVisible();
  await expect.element(screen.getByText("Recent messages only, starting from #41")).toBeVisible();
  expect(routes(screen, "recent")).toHaveLength(0);

  await button(screen, "Jump to start").click();
  expect(position(screen)).toBe("Paused #41");
  expect(routes(screen, "recent")).toHaveLength(2);
  await button(screen, "Next message").click();
  expect(position(screen)).toBe("Paused #43");
  expect(routes(screen, "recent")[0]).toHaveAttribute("data-edge-to", "coordinator");
  expect(routes(screen, "pending")[0]).toHaveAttribute("data-edge-to", `member:${reviewer.id}`);
  await nodeList(screen).getByRole("button", { name: "@reviewer", exact: true }).click();
  const pending = screen.getByRole("region", { name: "@reviewer" }).getByRole("listitem");
  await expect.element(pending.getByText("Waiting for a reply")).toBeVisible();
  await expect.element(pending.getByText("#41")).toBeVisible();
  await button(screen, "Next message").click();
  expect(position(screen)).toBe("Paused #44");
  expect(routes(screen, "recent")).toHaveLength(0);
  await button(screen, "Previous message").click();
  expect(position(screen)).toBe("Paused #43");

  const slider = screen.getByRole("slider", { name: "Playback position" });
  const input = slider.element();
  if (!(input instanceof HTMLInputElement)) throw new Error("Expected a range input");
  await act(() => {
    input.valueAsNumber = 0;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(input.getAttribute("aria-valuetext")).toMatch(/^#41, .+/u);
  expect(position(screen)).toBe("Paused #41");
  expect(routes(screen)).toHaveLength(2);
  expect(
    routes(screen).every((route) => route.getAttribute("data-edge-from") === "coordinator"),
  ).toBe(true);
  await nodeList(screen).getByRole("button", { name: "@builder", exact: true }).click();
  const detail = screen.getByRole("region", { name: "@builder" });
  await expect.element(detail.getByText("Mentioned #41")).toBeVisible();
  await expect.element(detail.getByText("#43", { exact: true })).not.toBeInTheDocument();

  input.focus();
  await userEvent.keyboard("{End}");
  expect(position(screen)).toBe("Paused #44");
  await userEvent.keyboard("{Home}");
  expect(position(screen)).toBe("Paused #41");
});

it("三档倍速依次取消旧计时，播到末条回到实时", async () => {
  await using screen = await render(<SwarmGraph snapshot={replay} />);
  using _timers = fakeTimers();
  await press(screen, "0.5x");
  await press(screen, "Play");
  await advance(1999);
  expect(position(screen)).toBe("Playing #41");
  await advance(1);
  expect(position(screen)).toBe("Playing #43");

  await press(screen, "1x");
  await advance(999);
  expect(position(screen)).toBe("Playing #43");
  await press(screen, "2x");
  await advance(499);
  expect(position(screen)).toBe("Playing #43");
  await advance(1);
  expect(position(screen)).toBe("Following #44");
  expect(screen.container.querySelector("[data-announcement]")).toHaveTextContent(
    "Playback finished at #44",
  );
  await expect.element(button(screen, "Live")).toHaveAttribute("aria-pressed", "true");

  await press(screen, "1x");
  await press(screen, "Play");
  await advance(999);
  expect(position(screen)).toBe("Playing #41");
  await advance(1);
  expect(position(screen)).toBe("Playing #43");
});

it("追加新消息不重置倒计时，淘汰锚点迁移，清空窗口复位", async () => {
  await using screen = await render(<SwarmGraph snapshot={replay} />);
  using _timers = fakeTimers();
  await press(screen, "Play");
  await advance(750);
  const updated = { ...replay, messages: [...messages, message(45)], nextSeq: 46 };
  await screen.rerender(<SwarmGraph snapshot={updated} />);
  await advance(250);
  expect(position(screen)).toBe("Playing #43");
  await advance(1000);
  expect(position(screen)).toBe("Playing #44");

  await screen.rerender(
    <SwarmGraph snapshot={{ ...updated, messages: [message(45), message(46)] }} />,
  );
  expect(position(screen)).toBe("Paused #45");
  expect(screen.container.querySelector("[data-anchor-notice]")).toHaveTextContent(
    "Anchored message left the window; moved to #45",
  );
  await advance(2000);
  expect(position(screen)).toBe("Paused #45");

  await press(screen, "Play");
  await screen.rerender(<SwarmGraph snapshot={{ ...replay, messages: [] }} />);
  await advance(2000);
  expect(position(screen)).toBe("No messages");
  expect(screen.container.querySelector("[data-anchor-notice]")).toBeNull();
  await screen.rerender(<SwarmGraph snapshot={updated} />);
  expect(position(screen)).toBe("Following #45");
});

it("断线、文档隐藏、换群和卸载彻底取消定时", async () => {
  await using screen = await render(<SwarmGraph snapshot={replay} />);
  using _timers = fakeTimers();
  using visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  using clear = vi.spyOn(window, "clearTimeout");
  await press(screen, "Play");
  clear.mockClear();
  await screen.rerender(<SwarmGraph snapshot={replay} online={false} />);
  expect(clear).toHaveBeenCalledOnce();
  expect(position(screen)).toBe("Paused #41");
  expect(button(screen, "Live").element()).toBeDisabled();
  expect(button(screen, "Play").element()).toBeDisabled();

  await screen.rerender(<SwarmGraph snapshot={replay} />);
  await advance(1000);
  expect(position(screen)).toBe("Paused #41");
  await press(screen, "Play");
  clear.mockClear();
  visibility.mockReturnValue("hidden");
  await act(() => document.dispatchEvent(new Event("visibilitychange")));
  expect(clear).toHaveBeenCalled();
  expect(position(screen)).toBe("Paused #41");
  visibility.mockReturnValue("visible");
  await act(() => document.dispatchEvent(new Event("visibilitychange")));
  await advance(1000);
  expect(position(screen)).toBe("Paused #41");

  await press(screen, "Play");
  clear.mockClear();
  const id = SwarmId.make("different-swarm");
  const switched = {
    ...replay,
    swarm: { ...replay.swarm, id },
    messages: messages.map((item) => ({ ...item, swarmId: id })),
  };
  await screen.rerender(<SwarmGraph snapshot={switched} />);
  expect(clear).toHaveBeenCalled();
  expect(position(screen)).toBe("Following #44");
  await press(screen, "Play");
  clear.mockClear();
  await screen.unmount();
  expect(clear).toHaveBeenCalled();
  await advance(1000);
  expect(screen.container).toBeEmptyDOMElement();
});

it("双向曲线各走一侧，选中仅突出一跳并提供成员动作", async () => {
  const onOpenBoardMember = vi.fn();
  const onSelectMember = vi.fn();
  const view = {
    ...replay,
    messages: [
      ...messages,
      { ...message(45), sender: "user", mentions: ["reviewer"] },
      { ...message(46), sender: "system", mentions: ["reviewer"] },
    ],
  };
  await using screen = await render(
    <SwarmGraph
      snapshot={view}
      onOpenBoardMember={onOpenBoardMember}
      onSelectMember={onSelectMember}
    />,
  );
  await button(screen, "Mentions").click();
  const curves = routes(screen).filter((route) => route.getAttribute("d")?.includes(" Q "));
  expect(curves).toHaveLength(2);
  expect(curves[0]?.getAttribute("d")).not.toBe(curves[1]?.getAttribute("d"));
  for (const curve of curves) {
    const marker = curve.getAttribute("marker-end")?.match(/^url\(#(.+)\)$/u)?.[1];
    expect(marker && document.getElementById(marker)?.localName).toBe("marker");
  }

  await nodeList(screen).getByRole("button", { name: "@builder", exact: true }).click();
  const paths = routes(screen);
  expect(paths.filter((route) => route.getAttribute("data-edge-active") === "true")).toHaveLength(
    2,
  );
  expect(paths.filter((route) => route.getAttribute("opacity") === "0.12")).toHaveLength(3);
  const summary = screen.getByRole("region", { name: "@builder" });
  await expect.element(summary.getByText("1 mention").first()).toBeVisible();
  await expect.element(summary.getByText("#43", { exact: true }).last()).toBeVisible();
  await button(screen, "View messages").click();
  await button(screen, "Inspect member").click();
  expect(onOpenBoardMember).toHaveBeenCalledExactlyOnceWith(member.id);
  expect(onSelectMember).toHaveBeenCalledExactlyOnceWith(member.id);

  for (const label of ["Coordinator", "User", "System"]) {
    await nodeList(screen).getByRole("button", { name: label, exact: true }).click();
    await expect.element(screen.getByRole("region", { name: label })).toBeVisible();
    await expect.element(button(screen, "View messages")).not.toBeInTheDocument();
    await expect.element(button(screen, "Inspect member")).not.toBeInTheDocument();
  }
  await userEvent.keyboard("{Escape}");
  await expect.element(screen.getByRole("region", { name: "System" })).not.toBeInTheDocument();

  await screen.rerender(<SwarmGraph snapshot={view} />);
  await nodeList(screen).getByRole("button", { name: "@builder", exact: true }).click();
  await expect.element(button(screen, "View messages")).not.toBeInTheDocument();
  await expect.element(button(screen, "Inspect member")).not.toBeInTheDocument();
  await screen.rerender(<SwarmGraph snapshot={{ ...view, members: [reviewer] }} />);
  await expect.element(summary).not.toBeInTheDocument();
});

it.each([320, 520])("%i px 下两张图和键盘控件可达，空态完全静止", async (width) => {
  const container = document.createElement("div");
  container.style.width = `${width}px`;
  const empty = { ...snapshot, members: [] };
  await using screen = await render(<SwarmGraph snapshot={empty} />, { container });
  await expect.element(screen.getByText("No messages to replay yet")).toBeVisible();
  await expect.element(screen.getByText("No work groups yet")).toBeVisible();
  await expect.element(screen.getByText("No members yet")).toBeVisible();
  await expect.element(button(screen, "Jump to start")).toBeDisabled();
  await expect.element(button(screen, "Play")).toBeDisabled();
  await expect.element(screen.getByRole("slider")).toBeDisabled();

  await screen.rerender(<SwarmGraph snapshot={{ ...replay, overview: snapshot.overview }} />);
  const hive = screen.getByRole("group", { name: "Hive of current members and work groups." });
  await expect.element(hive.getByText("All members")).toBeVisible();
  const memberNode = hive.getByRole("button", { name: "@builder", exact: true });
  expect(memberNode.element().getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
  await button(screen, "Mentions").click();
  const mentions = screen.getByRole("group", { name: "Directed mentions between members." });
  await expect.element(mentions).toBeVisible();
  expect(
    mentions.getByRole("button", { name: "@builder" }).element().getBoundingClientRect().width,
  ).toBeGreaterThanOrEqual(44);
  expect(container.scrollWidth).toBe(width);

  await screen.rerender(<SwarmGraph snapshot={{ ...snapshot, messages: [message(1)] }} />);
  await expect.element(screen.getByText("No mention relationships yet")).toBeVisible();
  const memberButton = nodeList(screen).getByRole("button", { name: "@builder", exact: true });
  const memberElement = memberButton.element();
  if (!(memberElement instanceof HTMLElement)) throw new Error("Expected a member button");
  memberElement.focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(memberButton).toHaveAttribute("aria-pressed", "true");
  expect(container.querySelector("animate, animateTransform, animateMotion")).toBeNull();
  expect(
    container
      .getAnimations({ subtree: true })
      .filter((animation) => animation.effect?.getTiming().iterations === Infinity),
  ).toHaveLength(0);
  for (const svg of container.querySelectorAll("svg")) {
    expect(
      svg.getAttribute("aria-hidden") === "true" ||
        svg.querySelector("title") !== null ||
        svg.closest("button[aria-label]") !== null,
    ).toBe(true);
  }
});

it("320px 上下排互提和单向提及均避开协调器及其他头像", async () => {
  const longTitle = "跨平台协作工作组".repeat(5);
  const members = Array.from({ length: 8 }, (_, i) => ({
    ...member,
    id: SwarmMemberId.make("m" + i),
    name: "worker" + i,
  }));
  const view = {
    ...snapshot,
    members,
    overview: {
      ...snapshot.overview,
      groups: members.slice(0, 3).map(({ name }) => ({
        id: name,
        title: name === "worker0" ? longTitle : "工作组 " + name,
        owner: name,
        status: "in_progress" as const,
      })),
    },
    messages: [
      {
        ...message(1),
        sender: "worker1",
        memberId: members[1]!.id,
        mentions: ["worker6", "worker7", "worker3"],
      },
      { ...message(2), sender: "worker6", memberId: members[6]!.id, mentions: ["worker1"] },
    ],
    nextSeq: 3,
  };
  const container = document.createElement("div");
  container.style.width = "320px";
  await using screen = await render(<SwarmGraph snapshot={view} />, { container });
  const titles = [...container.querySelectorAll<SVGTextElement>("rect + text")].map((title) =>
    title.getBBox(),
  );
  expect(titles).toHaveLength(4);
  const work = container.querySelectorAll<SVGPathElement>("path[data-edge-kind=work]");
  expect(work).toHaveLength(members.length);
  const heading = [...container.querySelectorAll<SVGTextElement>("rect + text")].find(
    (text) => text.querySelector("title")?.textContent === longTitle,
  );
  if (!heading) throw new Error("缺少完整工作组标题");
  expect(heading.lastChild?.textContent).toMatch(/…$/u);
  const clipId = heading.getAttribute("clip-path")?.match(/^url\(#(.+)\)$/u)?.[1];
  const clip = container.querySelector<SVGRectElement>(`clipPath[id="${clipId}"] > rect`);
  const mask = heading.previousElementSibling;
  if (!clip || !(mask instanceof SVGRectElement)) throw new Error("缺少标题裁剪区或遮罩");
  const bounds = mask.getBBox();
  const clipped = clip.getBBox();
  const ink = heading.getBBox();
  expect(bounds.x).toBeGreaterThan(6);
  expect(bounds.x + bounds.width).toBeLessThan(314);
  expect(clipped.x).toBeGreaterThan(bounds.x);
  expect(clipped.x + clipped.width).toBeLessThan(bounds.x + bounds.width);
  expect(clipped.y).toBe(bounds.y);
  expect(clipped.height).toBe(bounds.height);
  expect(ink.x).toBeGreaterThan(clipped.x);
  expect(ink.x + ink.width).toBeLessThan(clipped.x + clipped.width);
  for (const path of work) expectClearPath(path, [...titles, bounds, clipped]);
  await button(screen, "Mentions").click();
  const paths = container.querySelectorAll<SVGPathElement>("path[data-edge-kind=route]");
  expect(paths).toHaveLength(4);
  const boxes = [...container.querySelectorAll<SVGCircleElement>("[data-node-key] > circle")].map(
    (circle) => ({
      key: circle.parentElement?.getAttribute("data-node-key"),
      box: circle.getBBox(),
    }),
  );
  expect(boxes).toHaveLength(9);
  for (const path of paths) {
    const obstacles = boxes.filter(
      ({ key }) => key !== path.dataset.edgeFrom && key !== path.dataset.edgeTo,
    );
    expectClearPath(
      path,
      obstacles.map(({ box }) => box),
    );
  }
});

function expectClearPath(path: SVGPathElement, boxes: readonly DOMRect[]) {
  const length = path.getTotalLength();
  for (let i = 0; i <= length; i++) {
    const { x, y } = path.getPointAtLength(i);
    if (
      boxes.some(
        (box) => x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height,
      )
    ) {
      throw new Error(`连线穿过节点或标题 (${x}, ${y})`);
    }
  }
}
