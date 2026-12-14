// Model palettes and procedural effects adapted from agy-capsule (MIT).

import { classifyModelName } from "./adapter";
import { clamp, stepMotion, type Settings } from "./effortEngine";

const palettes = {
  neon: ["#3d0d26", "#bd534a", "#f8c6c0"],
  argon: ["#19163c", "#6f58ba", "#dad2fa"],
  hydrogen: ["#0d2e45", "#3c9cb5", "#c7f4fa"],
  carbon: ["#151518", "#383840", "#e0ab58"],
  flash: ["#3a2d0a", "#cca024", "#ffe9a8"],
  opus: ["#331e18", "#b95839", "#ffe2ce"],
  sonnet: ["#33221d", "#a96550", "#ffe3d3"],
  haiku: ["#1a2d2d", "#5b9690", "#b8dad6"],
  codex: ["#2c165e", "#5b21b6", "#c4b5fd"],
} as const;

export function resolveMotionTheme(model: string, settings: Settings) {
  const name = model.toLowerCase();
  const detected =
    /aoko/i.test(name) && !/gpt|gemini/i.test(name) ? "claude" : classifyModelName(name);
  const family = settings.theme === "auto" ? detected : settings.theme;
  if (family === "claude") {
    return {
      palette: name.includes("haiku")
        ? palettes.haiku
        : name.includes("sonnet")
          ? palettes.sonnet
          : palettes.opus,
      pattern: settings.claudeTheme,
    };
  }
  if (family === "codex" || family === "other") {
    return { palette: palettes.codex, pattern: settings.codexTheme };
  }
  return {
    palette: name.includes("neon")
      ? palettes.neon
      : name.includes("argon")
        ? palettes.argon
        : name.includes("hydrogen")
          ? palettes.hydrogen
          : name.includes("carbon")
            ? palettes.carbon
            : palettes.flash,
    pattern: settings.geminiTheme,
  };
}

type Theme = ReturnType<typeof resolveMotionTheme>;
type Pattern = Theme["pattern"] | Settings["orchestrator3dStyle"] | "dock";

function hash(index: number, seed: number) {
  const value = Math.sin(index * 127.1 + seed * 311.7) * 43758.5453;
  return value - Math.floor(value);
}

function drawStar(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4;
    const radius = i % 2 === 0 ? r : r * 0.22;
    ctx.lineTo(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius);
  }
  ctx.closePath();
  ctx.fill();
}

function paint(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  theme: { palette: Theme["palette"]; pattern: Pattern },
  energy: number,
  seconds: number,
  dark: boolean,
) {
  const [base, middle, light] = theme.palette;
  const fill = ctx.createLinearGradient(0, 0, w, h);
  fill.addColorStop(0, base);
  fill.addColorStop(1, middle);
  ctx.fillStyle = fill;
  ctx.globalAlpha = dark ? 0.92 : 0.78;
  ctx.fillRect(0, 0, w, h);

  switch (theme.pattern) {
    case "matrix":
    case "c-matrix":
      ctx.fillStyle = light;
      for (let row = 0; row < 6; row++) {
        const cell = h / 6;
        for (let col = 0; col < w / cell; col++) {
          const pulse = (1 + Math.sin(col * 0.65 + row * 0.8 - seconds * 12)) / 2;
          ctx.globalAlpha = 0.13 + pulse * (0.15 + energy * 0.55) * hash(col, row);
          ctx.fillRect(col * cell + 1, row * cell + 1, cell * 0.65, cell * 0.65);
        }
      }
      break;

    case "bars":
    case "c-louver":
      ctx.fillStyle = light;
      for (let i = 0; i < w / 5; i++) {
        const wave = (1 + Math.sin(i * 0.33 - seconds * 8)) / 2;
        const height = h * (0.18 + wave * (0.32 + 0.35 * energy));
        ctx.globalAlpha = 0.2 + wave * 0.5;
        ctx.fillRect(i * 5, (h - height) / 2, 2, height);
      }
      break;

    case "ribbon":
    case "helix":
      ctx.strokeStyle = light;
      ctx.lineWidth = 1.5;
      for (let strand = 0; strand < 2; strand++) {
        ctx.globalAlpha = 0.36 + energy * 0.4;
        ctx.beginPath();
        for (let x = 0; x <= w; x += 3) {
          const phase = x * 0.055 + strand * Math.PI - seconds * 9;
          ctx.lineTo(x, h * (0.5 + (0.16 + energy * 0.15) * Math.sin(phase)));
        }
        ctx.stroke();
      }
      break;

    case "spark":
    case "c-spark":
    case "nebula":
    case "orbital":
    case "chamber": {
      const orbit = theme.pattern === "orbital";
      const nebula = theme.pattern === "nebula";
      const chamber = theme.pattern === "chamber";
      if (nebula) {
        for (let i = 0; i < 3; i++) {
          const x = w * ((hash(i, 10) + seconds * 0.15) % 1);
          const y = h * (0.4 + 0.25 * Math.sin(i + seconds * 4));
          const cloud = ctx.createRadialGradient(x, y, 0, x, y, h * 1.8);
          cloud.addColorStop(0, i % 2 === 0 ? light : middle);
          cloud.addColorStop(1, "transparent");
          ctx.globalAlpha = 0.24 + energy * 0.12;
          ctx.fillStyle = cloud;
          ctx.fillRect(0, 0, w, h);
        }
      }
      if (orbit || chamber) {
        ctx.strokeStyle = light;
        ctx.globalAlpha = 0.38;
        ctx.beginPath();
        ctx.ellipse(w / 2, h / 2, w * 0.38, h * 0.34, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = light;
      for (let i = 0; i < 8 + energy * 24; i++) {
        const phase = seconds * (1 + hash(i, 4)) + i;
        const drift = (hash(i, 1) + seconds * 0.2) % 1;
        const x = orbit ? w * (0.5 + 0.38 * Math.cos(phase)) : w * drift;
        const y = h * (orbit ? 0.5 + 0.34 * Math.sin(phase) : 0.1 + hash(i, 2) * 0.8);
        const radius = 0.55 + hash(i, 3) * 2.1;
        ctx.globalAlpha = 0.18 + (0.54 * (1 + Math.sin(phase * 2))) / 2;
        if (!nebula && !chamber && i % 3 === 0) drawStar(ctx, x, y, radius * 1.8);
        else {
          ctx.beginPath();
          ctx.arc(x, y, radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      break;
    }

    case "orb": {
      const radius = h * (0.25 + energy * 0.14);
      const x = radius + (w - 2 * radius) * energy;
      const y = h / 2;
      const body = ctx.createRadialGradient(x - radius * 0.23, y - radius * 0.31, 0, x, y, radius);
      body.addColorStop(0, light);
      body.addColorStop(0.6, middle);
      body.addColorStop(1, base);
      ctx.fillStyle = body;
      ctx.globalAlpha = 0.93;
      ctx.beginPath();
      for (let i = 0; i <= 32; i++) {
        const angle = (i * Math.PI) / 16;
        const ripple = radius * (1 + 0.08 * Math.sin(angle * 3 - seconds * 12));
        ctx.lineTo(x + ripple * Math.cos(angle), y + ripple * Math.sin(angle));
      }
      ctx.closePath();
      ctx.fill();
      break;
    }

    case "physical":
    case "beam":
    case "dock": {
      const x = w * clamp(energy + Math.sin(seconds * 8) * 0.08);
      const y = h / 2;
      const beam = theme.pattern !== "physical";
      const glow = beam
        ? ctx.createLinearGradient(x - h, 0, x + h, 0)
        : ctx.createRadialGradient(x, y, 0, x, y, h * 1.4);
      glow.addColorStop(0, beam ? "transparent" : light);
      if (beam) glow.addColorStop(0.5, light);
      glow.addColorStop(1, "transparent");
      ctx.fillStyle = glow;
      ctx.globalAlpha = 0.58 + 0.35 * energy;
      ctx.fillRect(0, 0, w, h);
      break;
    }
  }
  ctx.globalAlpha = 1;
}

export function createMotionSurface(
  canvas: HTMLCanvasElement,
  initialValue: number,
  onPosition?: (value: number | null) => void,
) {
  const document = canvas.ownerDocument;
  const window = document.defaultView;
  const ctx = canvas.getContext("2d");
  if (!window || !ctx) return null;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  let frame: number | null = null;
  let previousTime: number | null = null;
  let startedAt = 0;
  let motion = { position: initialValue, velocity: 0 };
  let target = initialValue;
  let theme: { palette: Theme["palette"]; pattern: Pattern };
  let slow = false;
  let width = 0;
  let height = 0;
  let dark = false;

  function stop() {
    if (frame !== null) window?.cancelAnimationFrame(frame);
    frame = null;
    previousTime = null;
    canvas.removeAttribute("data-running");
    onPosition?.(null);
    motion = { position: target, velocity: 0 };
  }

  function draw(time: number) {
    if (!window || !ctx || reduce.matches || document.hidden) {
      stop();
      return;
    }
    const elapsed = time - startedAt;
    motion = stepMotion(motion, target, (time - (previousTime ?? time - 16)) / 1000, slow);
    previousTime = time;
    if (
      elapsed >= (slow ? 680 : 230) ||
      (motion.position === target && elapsed >= (slow ? 160 : 90))
    ) {
      stop();
      return;
    }
    ctx.clearRect(0, 0, width, height);
    paint(ctx, width, height, theme, motion.position, elapsed / 1000, dark);
    if (!canvas.hasAttribute("data-running")) canvas.setAttribute("data-running", "");
    onPosition?.(motion.position);
    frame = window.requestAnimationFrame(draw);
  }

  function refreshAvailability() {
    if (reduce.matches || document.hidden) stop();
  }
  document.addEventListener("visibilitychange", refreshAvailability);
  reduce.addEventListener("change", refreshAvailability);

  return {
    play(value: number, model: string, settings: Settings, orchestrator = false) {
      target = value;
      if (reduce.matches || document.hidden) {
        stop();
        return;
      }
      const selected = resolveMotionTheme(model, settings);
      theme = {
        ...selected,
        pattern:
          !orchestrator || settings.orchestratorMode === "follow"
            ? selected.pattern
            : settings.orchestratorMode === "dock"
              ? "dock"
              : settings.orchestrator3dStyle,
      };
      slow = settings.motion === "full";
      startedAt = window.performance.now();
      if (frame !== null) return;
      const size = canvas.getBoundingClientRect();
      if (!size.width || !size.height) return;
      width = size.width;
      height = size.height;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      dark = document.documentElement.classList.contains("dark");
      frame = window.requestAnimationFrame(draw);
    },
    dispose() {
      stop();
      document.removeEventListener("visibilitychange", refreshAvailability);
      reduce.removeEventListener("change", refreshAvailability);
    },
  };
}
