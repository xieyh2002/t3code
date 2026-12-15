import type { SwarmMember, SwarmMemberStatus } from "@t3tools/contracts";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { SwarmIcon as EntrySwarmIcon, swarmMenuActions } from "./entry";
import { AllBeesIcon, CoordinatorBeeIcon, MemberBeeIcon, SwarmIcon } from "./SwarmIcons";

const presets = {
  frontend: ["#0369A1", "#7DD3FC"],
  backend: ["#047857", "#6EE7B7"],
  "ui-design": ["#BE185D", "#F9A8D4"],
  docs: ["#B45309", "#FCD34D"],
  summary: ["#6D28D9", "#C4B5FD"],
  escalation: ["#B91C1C", "#FCA5A5"],
} satisfies Record<NonNullable<SwarmMember["preset"]>, [string, string]>;

const statuses = {
  waiting: ["#16A34A", "#22C55E"],
  working: ["#2563EB", "#3B82F6"],
  stopped: ["#D97706", "#F59E0B"],
  killed: ["#6B7280", "#9CA3AF"],
  pending: ["#6B7280", "#9CA3AF"],
} satisfies Record<SwarmMemberStatus, [string, string]>;

const presetNames = Object.keys(presets) as (keyof typeof presets)[];
const statusNames = Object.keys(statuses) as SwarmMemberStatus[];

function measureSvg(icon: ReactElement) {
  const svg = renderToStaticMarkup(icon);
  const bytes = new TextEncoder().encode(svg).length;
  expect(bytes).toBeLessThan(1024);
  expect(svg).not.toMatch(/<(?:text|filter|image|animate)\b|\s(?:id|href)=/);
  return bytes;
}

function expectThemeColors(svg: string, [light, dark]: [string, string]) {
  expect(svg).toContain(`class="text-[${light}] dark:text-[${dark}]"`);
}

describe("Swarm 像素蜂图标", () => {
  it("完整 SVG 均符合 UTF-8 字节预算且不含禁用元素或属性", () => {
    const memberBytes = presetNames.flatMap((preset) =>
      statusNames.map((status) =>
        measureSvg(<MemberBeeIcon name="小蜂" preset={preset} status={status} size="lg" />),
      ),
    );
    const bytes = {
      SwarmIcon: measureSvg(<SwarmIcon size={32} />),
      CoordinatorBeeIcon: measureSvg(<CoordinatorBeeIcon size="lg" />),
      MemberBeeIcon: measureSvg(<MemberBeeIcon name="小蜂" preset={null} size="lg" />),
      MemberBeeIconMax: Math.max(...memberBytes),
      AllBeesIcon: measureSvg(<AllBeesIcon size="lg" />),
    };
    console.info("完整 SVG 的 UTF-8 字节数", bytes);
  });

  it("固定像素坐标与内部图形，并透传宿主图标类", () => {
    const props = {
      className: "size-3.5",
      viewBox: "0 0 24 24",
      shapeRendering: "geometricPrecision",
      dangerouslySetInnerHTML: { __html: "<text>占位</text>" },
    };
    const svgs = [
      renderToStaticMarkup(<SwarmIcon {...props} />),
      renderToStaticMarkup(<CoordinatorBeeIcon {...props} />),
      renderToStaticMarkup(<MemberBeeIcon {...props} name="小蜂" preset={null} />),
      renderToStaticMarkup(<AllBeesIcon {...props} />),
    ];
    for (const svg of svgs) {
      expect(svg).toContain('viewBox="0 0 16 16"');
      expect(svg).toContain('shape-rendering="crispEdges"');
      expect(svg).toContain('class="size-3.5"');
      expect(svg).toContain("<path");
      expect(svg).not.toContain("占位");
    }
    expect(
      renderToStaticMarkup(
        <SwarmIcon>
          <text>占位</text>
        </SwarmIcon>,
      ),
    ).not.toContain("占位");
  });

  it.each(presetNames)("预设 %s 使用固定的浅色和深色前景", (preset) => {
    const svg = renderToStaticMarkup(<MemberBeeIcon name="小蜂" preset={preset} />);
    expectThemeColors(svg, presets[preset]);
  });

  it("自定义成员根据原始 UTF-16 码元选色", () => {
    const fixtures = [
      ["A", "frontend"],
      ["", "backend"],
      ["c", "ui-design"],
      ["e\u0301", "docs"],
      ["é", "summary"],
      ["🐝", "escalation"],
      ["小蜂", "frontend"],
      [" 小蜂", "ui-design"],
    ] as const;
    for (const [name, preset] of fixtures) {
      const plain = renderToStaticMarkup(<MemberBeeIcon name={name} preset={null} />);
      const working = renderToStaticMarkup(
        <MemberBeeIcon name={name} preset={null} status="working" />,
      );
      expectThemeColors(plain, presets[preset]);
      expectThemeColors(working, presets[preset]);
    }
  });

  it("五种状态各有背景隔圈和指定颜色，省略状态时不画角点", () => {
    const plain = renderToStaticMarkup(<MemberBeeIcon name="小蜂" preset="frontend" />);
    const countPaths = (svg: string) => [...svg.matchAll(/<path\b/g)].length;
    expect(countPaths(plain)).toBe(3);
    for (const status of statusNames) {
      const svg = renderToStaticMarkup(
        <MemberBeeIcon name="小蜂" preset="frontend" status={status} />,
      );
      expect(countPaths(svg)).toBe(5);
      expect(svg).toContain('fill="var(--background,#fff)"');
      expectThemeColors(svg, statuses[status]);
    }
  });

  it("支持 16／24／32px、公共图标的显式尺寸和图内定位", () => {
    const sizes = [
      ["sm", 16],
      ["md", 24],
      ["lg", 32],
    ] as const;
    for (const [size, pixels] of sizes) {
      const props = { size, x: 8, y: 12 };
      const svgs = [
        renderToStaticMarkup(<CoordinatorBeeIcon {...props} />),
        renderToStaticMarkup(<MemberBeeIcon {...props} name="小蜂" preset={null} />),
        renderToStaticMarkup(<AllBeesIcon {...props} />),
      ];
      for (const svg of svgs) {
        expect(svg).toContain(`width="${pixels}" height="${pixels}"`);
        expect(svg).toContain('x="8" y="12"');
      }
    }
    expect(renderToStaticMarkup(<SwarmIcon />)).toContain('width="16" height="16"');
    expect(renderToStaticMarkup(<SwarmIcon size={12} />)).toContain('width="12" height="12"');
    expect(renderToStaticMarkup(<SwarmIcon size="1em" />)).toContain('width="1em" height="1em"');
  });

  it("默认装饰图标隐藏于辅助技术，显式命名或隐藏控制仍生效", () => {
    expect(renderToStaticMarkup(<SwarmIcon />)).toContain('aria-hidden="true"');
    const labelled = renderToStaticMarkup(<CoordinatorBeeIcon aria-label="协调器" />);
    expect(labelled).toContain('aria-label="协调器"');
    expect(labelled).not.toContain("aria-hidden");
    const labelledBy = renderToStaticMarkup(<AllBeesIcon aria-labelledby="团队成员" />);
    expect(labelledBy).toContain('aria-labelledby="团队成员"');
    expect(labelledBy).not.toContain("aria-hidden");
    expect(renderToStaticMarkup(<SwarmIcon aria-hidden={false} />)).toContain(
      'aria-hidden="false"',
    );
  });

  it("入口重新导出的组件也是菜单使用的组件", () => {
    expect(EntrySwarmIcon).toBe(SwarmIcon);
    expect(swarmMenuActions(() => {})[0]?.icon).toBe(SwarmIcon);
  });
});
