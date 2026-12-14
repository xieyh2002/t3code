// Slider physics adapted from LLYSH-HANNARI/antigravity-Codex-Claude-effort-slider (MIT).

import { msg } from "gt-react";

const SETTINGS_KEY = "t3ModelCapsule:effort:v1";

export const effortSettings = {
  theme: {
    label: msg("Theme family"),
    options: { auto: msg("Automatic"), gemini: "Gemini", claude: "Claude", codex: "Codex" },
  },
  geminiTheme: {
    label: msg("Gemini theme"),
    options: { physical: msg("Elemental"), ribbon: msg("Ribbon"), nebula: msg("Nebula") },
  },
  claudeTheme: {
    label: msg("Claude theme"),
    options: { matrix: msg("Dot matrix"), bars: msg("Light bars"), spark: msg("Starbursts") },
  },
  codexTheme: {
    label: msg("Codex theme"),
    options: { nebula: msg("Nebula"), beam: msg("Light beam"), orb: msg("Liquid orb") },
  },
  orchestratorMode: {
    label: msg("Orchestrator appearance"),
    options: { follow: msg("Follow slider"), dock: msg("Dock"), custom3d: msg("3D") },
  },
  orchestrator3dStyle: {
    label: msg("Orchestrator 3D theme"),
    options: {
      chamber: msg("Chamber"),
      helix: msg("Helix"),
      orbital: msg("Orbital"),
      "c-matrix": msg("Dot matrix"),
      "c-louver": msg("Light bars"),
      "c-spark": msg("Starbursts"),
      nebula: msg("Nebula"),
      beam: msg("Light beam"),
      orb: msg("Liquid orb"),
    },
  },
  orchestratorIcon: {
    label: msg("Orchestrator icon"),
    options: {
      prism: msg("Prism"),
      gravity: msg("Gravity"),
      semicircle: msg("Semicircle"),
      none: msg("None"),
    },
  },
  motion: { label: msg("Animation speed"), options: { fast: msg("Fast"), full: msg("Slow") } },
  ticks: {
    label: msg("Effort tick marks"),
    options: {
      highlight: msg("Highlight reached levels"),
      dim: msg("Keep all dim"),
      hidden: msg("Hide all"),
    },
  },
} as const;

export type Settings = {
  readonly [Key in keyof typeof effortSettings]: keyof (typeof effortSettings)[Key]["options"];
};

export const defaultSettings: Settings = {
  theme: "auto",
  geminiTheme: "physical",
  claudeTheme: "matrix",
  codexTheme: "nebula",
  orchestratorMode: "follow",
  orchestrator3dStyle: "helix",
  orchestratorIcon: "prism",
  motion: "fast",
  ticks: "highlight",
};

export function readSettings() {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "null");
    if (!raw || typeof raw !== "object") return defaultSettings;
    const values: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(effortSettings)) {
      const value: unknown = Reflect.get(raw, key);
      if (typeof value === "string" && Object.hasOwn(field.options, value)) values[key] = value;
    }
    return { ...defaultSettings, ...values };
  } catch {
    return defaultSettings;
  }
}

export function writeSettings(settings: Settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ v: 1, ...settings }));
  } catch {
    // The current window still uses the chosen settings when storage is unavailable.
  }
}

export function clamp(value: number) {
  return Math.max(0, Math.min(1, value));
}

export function detentIndex(fraction: number, count: number) {
  return Math.round(clamp(fraction) * Math.max(0, count - 1));
}

export type Motion = { position: number; velocity: number };

export function stepMotion(motion: Motion, target: number, seconds: number, slow: boolean) {
  const maxSpeed = slow ? 2.6 : 8.5;
  const accel = slow ? 20 : 95;
  const decel = slow ? 14 : 75;
  const distance = target - motion.position;
  const direction = Math.sign(distance);
  const velocity = motion.velocity;
  if (Math.abs(distance) < 0.002 && Math.abs(velocity) < 0.04) {
    return { position: target, velocity: 0 };
  }
  const braking =
    velocity * direction > 0 && (velocity * velocity) / (2 * decel) >= Math.abs(distance);
  const dt = Math.min(seconds, 0.05);
  const nextVelocity = Math.max(
    -maxSpeed,
    Math.min(maxSpeed, velocity + direction * (braking ? -decel : accel) * dt),
  );
  const position = clamp(motion.position + nextVelocity * dt);
  if (distance === 0 || Math.sign(target - position) !== direction)
    return { position: target, velocity: 0 };
  return { position, velocity: nextVelocity };
}
