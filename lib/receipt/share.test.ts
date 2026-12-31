import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const blob = new Blob(["png"], { type: "image/png" });
const share = vi.fn<(data: ShareData) => Promise<void>>();
const canShare = vi.fn<(data: ShareData) => boolean>();
const anchor = { href: "", download: "", click: vi.fn() };
const revoke = vi.fn();
let shareReceipt: typeof import("./share").shareReceipt;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  share.mockResolvedValue();
  canShare.mockReturnValue(true);
  vi.stubGlobal("navigator", { share, canShare });
  vi.stubGlobal("document", { createElement: () => anchor });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:1");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(revoke);
  vi.resetModules();
  ({ shareReceipt } = await import("./share"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("shareReceipt", () => {
  it("opens the menu at once with the image, inside the tap", async () => {
    const outcome = shareReceipt(blob);
    expect(share).toHaveBeenCalledTimes(1);
    const { files, ...rest } = share.mock.calls[0][0];
    expect(rest).toEqual({});
    expect(files![0]).toMatchObject({ name: "ruma.png", type: "image/png", size: blob.size });
    expect(await outcome).toBe("shared");
    expect(anchor.click).not.toHaveBeenCalled();
  });

  it("downloads when files can't be shared", async () => {
    canShare.mockReturnValue(false);
    expect(await shareReceipt(blob)).toBe("downloaded");
    expect(share).not.toHaveBeenCalled();
    expect(anchor).toMatchObject({ href: "blob:1", download: "ruma.png" });
    expect(anchor.click).toHaveBeenCalledTimes(1);
  });

  it("downloads in browsers without a share menu", async () => {
    vi.stubGlobal("navigator", {});
    expect(await shareReceipt(blob)).toBe("downloaded");
  });

  it("downloads when the menu is refused", async () => {
    share.mockRejectedValue(new DOMException("", "NotAllowedError"));
    expect(await shareReceipt(blob)).toBe("downloaded");
  });

  it("takes a closed menu as a choice", async () => {
    share.mockRejectedValue(new DOMException("", "AbortError"));
    expect(await shareReceipt(blob)).toBe("cancelled");
    expect(anchor.click).not.toHaveBeenCalled();
  });

  it("opens one menu on a double tap", async () => {
    share.mockReturnValue(new Promise(() => {}));
    void shareReceipt(blob);
    expect(await shareReceipt(blob)).toBe("cancelled");
    expect(share).toHaveBeenCalledTimes(1);
  });

  it("downloads once on a double tap, and again later", async () => {
    canShare.mockReturnValue(false);
    await shareReceipt(blob);
    expect(await shareReceipt(blob)).toBe("downloaded");
    expect(anchor.click).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    await shareReceipt(blob);
    expect(anchor.click).toHaveBeenCalledTimes(2);
  });

  it("releases the image after the download had time to start", async () => {
    canShare.mockReturnValue(false);
    await shareReceipt(blob);
    expect(revoke).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(revoke).toHaveBeenCalledWith("blob:1");
  });
});
