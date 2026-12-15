import type { CrewMember, CrewMemberStatus } from "@t3tools/contracts";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { AllCrewIcon, CoordinatorCrewIcon, CrewIcon, MemberCrewIcon } from "./CrewIcons";

const presets = {
  frontend: ["#0369A1", "#7DD3FC"],
  backend: ["#047857", "#6EE7B7"],
  "ui-design": ["#BE185D", "#F9A8D4"],
  docs: ["#B45309", "#FCD34D"],
  summary: ["#6D28D9", "#C4B5FD"],
  escalation: ["#B91C1C", "#FCA5A5"],
} satisfies Record<NonNullable<CrewMember["preset"]>, [string, string]>;

const statuses = {
  pending: ["#6B7280", "#9CA3AF"],
  working: ["#2563EB", "#3B82F6"],
  waiting: ["#16A34A", "#22C55E"],
  stopped: ["#B45309", "#F59E0B"],
  killed: ["#6B7280", "#9CA3AF"],
} satisfies Record<CrewMemberStatus, [string, string]>;

const presetNames = Object.keys(presets) as (keyof typeof presets)[];
const statusNames = Object.keys(statuses) as CrewMemberStatus[];

function measureSvg(icon: ReactElement) {
  const svg = renderToStaticMarkup(icon);
  const bytes = new TextEncoder().encode(svg).length;
  expect(bytes).toBeLessThan(1024);
  expect(svg).toMatch(/^<svg\b.*<\/svg>$/);
  expect(svg).toContain('viewBox="0 0 16 16"');
  expect(svg).toContain('shape-rendering="crispEdges"');
  expect(svg.match(/<svg\b/g)).toHaveLength(1);
  expect(svg).not.toMatch(/<(?:text|filter|image|animate)\b|\s(?:id|(?:xlink:)?href)=/i);
  expect(svg).not.toMatch(/bee|hive|wing|stripe|stinger|antenna|honeycomb|蜂|翅膀|触须|尾针/i);
  return bytes;
}

function expectThemeColors(svg: string, [light, dark]: [string, string]) {
  expect(svg).toContain(`class="text-[${light}] dark:text-[${dark}]" fill="currentColor"`);
}

function luminance(hex: string) {
  const channels = [1, 3, 5].map((offset) => {
    const srgb = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrast(first: string, second: string) {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

describe("Crew 像素头盔图标", () => {
  it("四枚图标及全部三十种预设与状态组合均低于 SVG 字节预算", () => {
    const memberBytes = presetNames.flatMap((preset) =>
      statusNames.map((status) =>
        measureSvg(<MemberCrewIcon name="乘员" preset={preset} status={status} size="lg" />),
      ),
    );
    console.info("完整 SVG 的 UTF-8 字节数", {
      CrewIcon: measureSvg(<CrewIcon size={32} />),
      CoordinatorCrewIcon: measureSvg(<CoordinatorCrewIcon size="lg" />),
      MemberCrewIcon: measureSvg(<MemberCrewIcon name="乘员" preset={null} size="lg" />),
      MemberCrewIconMax: Math.max(...memberBytes),
      AllCrewIcon: measureSvg(<AllCrewIcon size="lg" />),
    });
  });

  it("固定像素坐标和内部路径，透传宿主类及图内定位", () => {
    const props = {
      className: "size-3.5",
      x: 8,
      y: 12,
      viewBox: "0 0 24 24",
      shapeRendering: "geometricPrecision",
    };
    for (const injected of [
      { children: <text>外部子元素</text> },
      { dangerouslySetInnerHTML: { __html: "<text>外部内容</text>" } },
    ]) {
      const svgs = [
        renderToStaticMarkup(<CrewIcon {...props} {...injected} />),
        renderToStaticMarkup(<CoordinatorCrewIcon {...props} {...injected} />),
        renderToStaticMarkup(<MemberCrewIcon {...props} {...injected} name="乘员" preset={null} />),
        renderToStaticMarkup(<AllCrewIcon {...props} {...injected} />),
      ];
      for (const svg of svgs) {
        expect(svg).toContain('viewBox="0 0 16 16"');
        expect(svg).toContain('shape-rendering="crispEdges"');
        expect(svg).toContain('class="size-3.5"');
        expect(svg).toContain('x="8" y="12"');
        expect(svg).toContain("<path");
        expect(svg).not.toMatch(/0 0 24 24|geometricPrecision|外部/);
      }
    }
  });

  it.each(presetNames)("预设 %s 使用固定的浅色和深色前景", (preset) => {
    const svg = renderToStaticMarkup(<MemberCrewIcon name="乘员" preset={preset} />);
    expectThemeColors(svg, presets[preset]);
  });

  it("依据原始 UTF-16 码元哈希稳定选色", () => {
    const fixtures = [
      ["A", "frontend"],
      ["", "backend"],
      ["c", "ui-design"],
      ["e\u0301", "docs"],
      ["é", "summary"],
      ["🚀", "ui-design"],
      ["乘员", "backend"],
      [" 乘员", "escalation"],
      ["Crew", "frontend"],
      ["crew", "ui-design"],
    ] as const;
    for (const [name, preset] of fixtures) {
      const plain = renderToStaticMarkup(<MemberCrewIcon name={name} preset={null} />);
      const working = renderToStaticMarkup(
        <MemberCrewIcon name={name} preset={null} status="working" />,
      );
      expectThemeColors(plain, presets[preset]);
      expectThemeColors(working, presets[preset]);
    }
  });

  it("五种状态在同一角点绘制带背景隔圈的圆点，省略状态时保留头盔原形", () => {
    const plain = renderToStaticMarkup(<MemberCrewIcon name="乘员" preset="frontend" />);
    const plainPaths = plain.match(/<path\b[^>]*>/g) ?? [];
    expect(plainPaths).toHaveLength(3);
    for (const status of statusNames) {
      const svg = renderToStaticMarkup(
        <MemberCrewIcon name="乘员" preset="frontend" status={status} />,
      );
      const paths = svg.match(/<path\b[^>]*>/g) ?? [];
      expect(paths.slice(0, 3)).toEqual(plainPaths);
      expect(paths).toHaveLength(5);
      expect(paths[3]).toContain('fill="var(--background,#fff)" d="m12 0h2');
      expect(paths[4]).toContain('d="m12 1h2');
      expectThemeColors(paths[4]!, statuses[status]);
    }
  });

  it("支持三档头像尺寸以及入口图标的数字和字符串尺寸", () => {
    const sizes = [
      ["sm", 16],
      ["md", 24],
      ["lg", 32],
    ] as const;
    for (const [size, pixels] of sizes) {
      const svgs = [
        renderToStaticMarkup(<CoordinatorCrewIcon size={size} />),
        renderToStaticMarkup(<MemberCrewIcon size={size} name="乘员" preset={null} />),
        renderToStaticMarkup(<AllCrewIcon size={size} />),
      ];
      for (const svg of svgs) {
        expect(svg).toContain(`width="${pixels}" height="${pixels}"`);
      }
    }
    expect(renderToStaticMarkup(<CrewIcon />)).toContain('width="16" height="16"');
    expect(renderToStaticMarkup(<CrewIcon size={12} />)).toContain('width="12" height="12"');
    expect(renderToStaticMarkup(<CrewIcon size="1em" />)).toContain('width="1em" height="1em"');
  });

  it("装饰图标默认隐藏，显式命名和隐藏控制可透传", () => {
    const svgs = [
      renderToStaticMarkup(<CrewIcon />),
      renderToStaticMarkup(<CoordinatorCrewIcon />),
      renderToStaticMarkup(<MemberCrewIcon name="乘员" preset={null} />),
      renderToStaticMarkup(<AllCrewIcon />),
    ];
    for (const svg of svgs) {
      expect(svg).toContain('aria-hidden="true"');
    }
    const labelled = renderToStaticMarkup(<CoordinatorCrewIcon aria-label="队长" />);
    expect(labelled).toContain('aria-label="队长"');
    expect(labelled).not.toContain("aria-hidden");
    const labelledBy = renderToStaticMarkup(<AllCrewIcon aria-labelledby="crew-members" />);
    expect(labelledBy).toContain('aria-labelledby="crew-members"');
    expect(labelledBy).not.toContain("aria-hidden");
    expect(renderToStaticMarkup(<CrewIcon aria-hidden={false} />)).toContain('aria-hidden="false"');
  });

  it("浅深主题的轮廓、护目镜、金冠和状态前景达到 3:1 图形对比度", () => {
    const palette = [...Object.values(presets), ...Object.values(statuses)];
    const lightBackground = "#FCFCFC";
    const darkBackground = "#000000";
    const badgeEdge = "#71717A";
    const ink = "#202124";
    const gold = "#FBBF24";
    const ivory = "#FFF8E7";
    const entry = renderToStaticMarkup(<CrewIcon />);
    const captain = renderToStaticMarkup(<CoordinatorCrewIcon />);
    const all = renderToStaticMarkup(<AllCrewIcon />);
    for (const svg of [entry, captain, all]) {
      expect(svg).toContain(`fill="${gold}"`);
      expect(svg).toContain(`fill="${ink}"`);
    }
    expect(captain).toContain(`fill="${badgeEdge}"`);
    expect(captain).toContain('fill="#3F3F46"');
    expect(captain).toContain(`fill="${ivory}"`);

    const lightMinimum = Math.min(
      contrast("#18181B", lightBackground),
      contrast(badgeEdge, lightBackground),
      ...palette.map(([light]) => contrast(light, lightBackground)),
    );
    const darkMinimum = Math.min(
      contrast("#F5F5F5", darkBackground),
      contrast(badgeEdge, darkBackground),
      ...palette.map(([, dark]) => contrast(dark, darkBackground)),
    );
    const badgeMinimum = Math.min(contrast(gold, ink), contrast(ivory, ink));
    expect(lightMinimum).toBeGreaterThanOrEqual(3);
    expect(darkMinimum).toBeGreaterThanOrEqual(3);
    expect(badgeMinimum).toBeGreaterThanOrEqual(3);
    console.info("最小图形对比度", {
      浅色主题: `${lightMinimum.toFixed(2)}:1`,
      深色主题: `${darkMinimum.toFixed(2)}:1`,
      金冠和面罩: `${badgeMinimum.toFixed(2)}:1`,
    });
  });
});
