export function sourcePathAllowed(path) {
  if (typeof path !== "string" || /^[a-z]:/i.test(path) || path.includes("\\") || /[\x00-\x1f\x7f-\x9f]/.test(path) || !/\.tsx?$/.test(path)) return false;
  const segments = path.split("/");
  return segments.every((segment) =>
    segment !== "" && segment !== "." && segment !== ".." &&
    !segment.startsWith(".") && segment !== "node_modules" &&
    !/(?:^|[._-])(?:private|secret|credential|password|token|key)(?:[._-]|$)/i.test(segment)
  );
}
