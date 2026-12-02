import { beforeEach, describe, expect, it, vi } from "vitest";
import sample from "../../fixtures/json/sample-shop.erd.json";
import type { ErdDocument } from "../bindings/ErdDocument";
import { saveDocument } from "../lib/ipc";
import { useDiagramStore } from "../model/store";
import { autoSave } from "./actions";

vi.mock("../lib/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/ipc")>()),
  saveDocument: vi.fn(),
}));

const save = vi.mocked(saveDocument);
const state = () => useDiagramStore.getState();
const sampleDoc = sample as ErdDocument;

/** 파일에서 연 문서를 한 군데 고쳐서 "변경됨"으로 만든다 */
function openAndEdit(handle: number | null) {
  state().loadDocument(sampleDoc, "shop.erd.json", handle);
  state().updateTable("member", { comment: "고침" });
}

describe("자동 저장", () => {
  beforeEach(() => {
    save.mockReset();
    useDiagramStore.setState({ notice: null, autoSave: null });
  });

  it("저장 위치가 있고 바뀐 내용이 있으면 조용히 덮어쓴다 (토스트 없음)", async () => {
    openAndEdit(7);
    save.mockResolvedValue({ fileName: "shop.erd.json", handle: 7 });
    await autoSave();
    expect(save).toHaveBeenCalledWith(state().document, 7, false);
    expect(state().dirty).toBe(false);
    expect(state().notice).toBeNull();
    expect(state().autoSave).toMatchObject({ at: expect.any(Number) });
  });

  it("바뀐 내용이 없거나 한 번도 저장하지 않은 문서는 건너뛴다", async () => {
    state().loadDocument(sampleDoc, "shop.erd.json", 7);
    await autoSave();
    openAndEdit(null);
    await autoSave();
    expect(save).not.toHaveBeenCalled();
  });

  it("실패하면 토스트 대신 상태에 이유를 남기고 변경됨을 유지한다", async () => {
    openAndEdit(7);
    save.mockRejectedValue({ code: "io", message: "디스크가 가득 찼습니다", issues: [] });
    await autoSave();
    expect(state().dirty).toBe(true);
    expect(state().notice).toBeNull();
    expect(state().autoSave).toEqual({ error: "디스크가 가득 찼습니다" });
  });

  it("저장하는 사이 다른 문서를 열면 결과를 새 문서에 붙이지 않는다", async () => {
    openAndEdit(7);
    save.mockImplementation(async () => {
      state().loadDocument(sampleDoc, "other.erd.json", 9);
      return { fileName: "shop.erd.json", handle: 7 };
    });
    await autoSave();
    expect(state().fileName).toBe("other.erd.json");
    expect(state().fileHandle).toBe(9);
    expect(state().autoSave).toBeNull();
  });
});
