import { isValidElement } from "react";
import { describe, expect, it } from "vitest";
import { richText } from "./richText";

describe("richText", () => {
  it("bold와 코드만 요소로 바꾸고 나머지는 글 그대로 둔다", () => {
    const parts = richText("- **관계**: `coupon` → <b>member</b>");
    expect(parts[0]).toBe("- ");
    expect(isValidElement(parts[1]) && parts[1].type).toBe("strong");
    expect(parts[2]).toBe(": ");
    expect(isValidElement(parts[3]) && parts[3].type).toBe("code");
    expect(parts[4]).toBe(" → <b>member</b>");
  });

  it("짝이 맞지 않는 표시는 그대로 둔다", () => {
    expect(richText("2 ** 3 `x")).toEqual(["2 ** 3 `x"]);
  });
});
