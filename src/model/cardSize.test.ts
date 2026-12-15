import { describe, expect, it } from "vitest";
import type { NameMode } from "../bindings/NameMode";
import type { ErdDocument } from "../bindings/ErdDocument";
import type { Table } from "../bindings/Table";
import { autoWidth, cardWidth, MAX_CARD_WIDTH, MIN_CARD_WIDTH } from "./cardSize";

const doc = (tables: Table[], mode: NameMode = "physical"): ErdDocument => ({
  format: "erd-schema",
  version: 1,
  dialect: "mysql",
  tables,
  relationships: [],
  view: { nameMode: mode, showFkColumns: true },
});

const short: Table = { name: "a", columns: [{ name: "id", type: "INT", nullable: false }] };
const long: Table = {
  name: "member_withdrawal_request_history",
  logicalName: "회원 탈퇴 요청 이력",
  columns: [
    { name: "withdrawal_request_reason_detail_code", type: "VARCHAR(255)", nullable: true },
  ],
};

describe("카드 폭", () => {
  it("이름이 길면 넓어지고, 짧으면 최소 폭이다", () => {
    const d = doc([short, long]);
    expect(autoWidth(d, short)).toBe(200);
    expect(autoWidth(d, long)).toBeGreaterThan(300);
    expect(autoWidth(d, long)).toBeLessThanOrEqual(480);
  });

  it("논리명 보기에서는 논리명 길이로 잰다", () => {
    const named: Table = {
      ...short,
      columns: [
        {
          name: "id",
          logicalName: "아주 길게 지은 회원 식별 번호 컬럼",
          type: "INT",
          nullable: false,
        },
      ],
    };
    expect(autoWidth(doc([named], "logical"), named)).toBeGreaterThan(
      autoWidth(doc([named], "physical"), named),
    );
  });

  it("논리+물리 보기에서는 논리명 옆 물리명만큼 넓어진다", () => {
    const named: Table = {
      ...short,
      columns: [
        {
          name: "member_identification_number",
          logicalName: "회원 식별 번호",
          type: "BIGINT UNSIGNED",
          nullable: false,
        },
      ],
    };
    expect(autoWidth(doc([named], "both"), named)).toBeGreaterThan(
      autoWidth(doc([named], "logical"), named),
    );
  });

  it("직접 정한 폭을 쓰고, 범위를 넘으면 맞춘다", () => {
    expect(cardWidth(doc([{ ...long, width: 320 }]), { ...long, width: 320 })).toBe(320);
    expect(cardWidth(doc([]), { ...short, width: 10 })).toBe(MIN_CARD_WIDTH);
    expect(cardWidth(doc([]), { ...short, width: 99999 })).toBe(MAX_CARD_WIDTH);
  });
});
