export function shouldKeepCanvasOnQueryError(result: {
  preserveGraph?: boolean;
}): boolean {
  return result.preserveGraph === true;
}
