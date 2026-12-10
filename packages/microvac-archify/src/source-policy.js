export function sourcePathAllowed(path) {
  if (typeof path !== "string" || path.includes("\\") || !/\.tsx?$/.test(path)) return false;
  const segments = path.split("/");
  return segments.every((segment) =>
    segment !== "" && segment !== "." && segment !== ".." &&
    !segment.startsWith(".") && segment !== "node_modules" &&
    !/(?:^|[._-])(?:private|secret|credential|password|token|key)(?:[._-]|$)/i.test(segment)
  );
}
