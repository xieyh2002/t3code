/** 时间线产物路径的边界：只允许相对路径，按成员工作区解析。 */
const SWARM_TIMELINE_PATH_MAX_CHARS = 1024;

const SCREENSHOT_EXTENSIONS: ReadonlySet<string> = new Set(["png", "jpg", "jpeg", "webp", "gif"]);
const DRIVE_PREFIX = /^[A-Za-z]:/u;
const SEGMENT_SEPARATOR = /[\\/]+/u;

const isRelativeArtifactPath = (path: string): boolean => {
  if (path.length === 0 || path.length > SWARM_TIMELINE_PATH_MAX_CHARS) return false;
  if (path.includes("\u0000")) return false;
  if (path.startsWith("/") || path.startsWith("\\")) return false;
  if (DRIVE_PREFIX.test(path)) return false;
  return !path.split(SEGMENT_SEPARATOR).some((segment) => segment === "..");
};

/**
 * 面板在取文件前用同一规则自检，不信任服务端返回的历史条目。
 * `note` 不指向文件，路径必须为空；`screenshot` 只接受图片扩展名。
 */
export const isSwarmArtifactPath = (
  path: string,
  kind: "screenshot" | "artifact" | "note",
): boolean => {
  if (kind === "note") return path === "";
  if (!isRelativeArtifactPath(path)) return false;
  if (kind === "artifact") return true;
  const dot = path.lastIndexOf(".");
  if (dot <= 0 || dot === path.length - 1) return false;
  return SCREENSHOT_EXTENSIONS.has(path.slice(dot + 1).toLowerCase());
};
