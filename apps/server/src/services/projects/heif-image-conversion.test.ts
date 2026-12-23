import { beforeEach, describe, expect, it, vi } from "vitest";

const execHostFile = vi.hoisted(() => vi.fn());

vi.mock("@bb/process-utils", () => ({ execHostFile }));

const { convertHeifImageToJpeg } = await import("./heif-image-conversion.js");

describe("convertHeifImageToJpeg", () => {
  beforeEach(() => {
    execHostFile.mockReset();
  });

  it("falls through missing converters until one writes the JPEG", async () => {
    const written = new Set<string>();
    execHostFile.mockImplementation(async (command: string, args: string[]) => {
      if (command !== "ffmpeg") throw new Error(`spawn ${command} ENOENT`);
      written.add(args.at(-1) ?? "");
      return { stdout: "", stderr: "" };
    });

    await expect(
      convertHeifImageToJpeg("/tmp/in.heic", "/tmp/out.jpg", async (path) =>
        written.has(path),
      ),
    ).resolves.toBe(true);

    const commands = execHostFile.mock.calls.map(([command]) => command);
    expect(commands[0]).toBe("heif-dec");
    expect(commands.at(-1)).toBe("ffmpeg");
    expect(commands.indexOf("magick")).toBe(commands.length - 2);
  });

  it("skips a converter that exits cleanly without writing output", async () => {
    execHostFile.mockResolvedValue({ stdout: "", stderr: "" });

    await expect(
      convertHeifImageToJpeg("/tmp/in.heic", "/tmp/out.jpg", async () => false),
    ).resolves.toBe(false);
    expect(execHostFile.mock.calls.map(([command]) => command)).toContain(
      "magick",
    );
  });
});
