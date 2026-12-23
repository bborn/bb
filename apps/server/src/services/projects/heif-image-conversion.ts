import { execHostFile } from "@bb/process-utils";

const HEIF_CONVERSION_TIMEOUT_MS = 30_000;

interface HeifConverter {
  command: string;
  args: (input: string, output: string) => string[];
  platforms?: readonly NodeJS.Platform[];
}

const HEIF_CONVERTERS: readonly HeifConverter[] = [
  { command: "heif-dec", args: (input, output) => [input, output] },
  { command: "heif-convert", args: (input, output) => [input, output] },
  {
    command: "sips",
    args: (input, output) => ["-s", "format", "jpeg", input, "--out", output],
    platforms: ["darwin"],
  },
  { command: "magick", args: (input, output) => [`${input}[0]`, output] },
  {
    command: "ffmpeg",
    args: (input, output) => [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-i",
      input,
      "-frames:v",
      "1",
      "-q:v",
      "2",
      output,
    ],
  },
];

export async function convertHeifImageToJpeg(
  inputPath: string,
  outputPath: string,
  outputExists: (path: string) => Promise<boolean>,
): Promise<boolean> {
  for (const converter of HEIF_CONVERTERS) {
    if (
      converter.platforms &&
      !converter.platforms.includes(process.platform)
    ) {
      continue;
    }
    try {
      await execHostFile(
        converter.command,
        converter.args(inputPath, outputPath),
        { timeout: HEIF_CONVERSION_TIMEOUT_MS },
      );
    } catch {
      continue;
    }
    if (await outputExists(outputPath)) return true;
  }
  return false;
}
