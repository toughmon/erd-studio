// 테스트용 가짜 ACP 에이전트. 실제 모델 없이 ACP v1 규약(줄 단위 JSON-RPC)만 흉내 낸다.
// 동작은 FAKE_ACP_MODE 환경 변수로 고른다:
//   ok          정상 변환. 도중에 도구 권한 요청과 파일 읽기 요청을 보내 거절되는지 확인한다
//   repair      첫 답은 검증 실패(중복 테이블), 고쳐 달라는 요청에는 정상 답
//   garbage     항상 JSON이 아닌 답
//   auth        session/new에서 인증 필요 오류
//   login-text  Claude Code처럼 로그인 안내를 답 텍스트로 보낸다
//   crash       session/new에서 stderr에 쓰고 종료
//   hang        session/cancel이 올 때까지 답하지 않는다
//   chat        대화(모델 수정): 편집 명령을 보낸다. 하나는 일부러 실패시키고, 고쳐 달라는 요청에 고친다
//   chat-tool   대화 중 도구를 쓰려 하고, 취소되지 않으면 명령을 보낸다 (클라이언트가 막아야 한다)
import { createInterface } from "node:readline";
import { readdirSync } from "node:fs";
import { isAbsolute } from "node:path";

const mode = process.env.FAKE_ACP_MODE ?? "ok";
const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
const update = (sessionId, u) =>
  send({ method: "session/update", params: { sessionId, update: u } });

let nextId = 1000;
const waiting = new Map();
const ask = (method, params) =>
  new Promise((resolve) => {
    const id = nextId++;
    waiting.set(id, resolve);
    send({ id, method, params });
  });

let promptCount = 0;
let pendingPrompt = null;

const VALID = {
  format: "erd-schema",
  version: 1,
  dialect: "mysql",
  tables: [
    { name: "team", columns: [{ name: "id", type: "INT", pk: true, nullable: false }] },
    {
      name: "player",
      columns: [
        { name: "id", type: "INT", pk: true, nullable: false },
        { name: "team_id", type: "INT", nullable: false },
      ],
    },
  ],
  relationships: [
    {
      from: { table: "player", columns: ["team_id"] },
      to: { table: "team", columns: ["id"] },
      cardinality: "many-to-one",
      // 에이전트가 선 경로를 넣어도 앱이 버려야 한다
      route: { x: 999 },
    },
  ],
  // 에이전트가 좌표를 넣어도 앱이 버려야 한다
  layout: { team: { x: 1, y: 2 } },
};
const DUPLICATE = {
  ...VALID,
  tables: [VALID.tables[0], { ...VALID.tables[0], name: "TEAM" }],
  relationships: [],
};

async function streamReply(sessionId, text) {
  for (let i = 0; i < text.length; i += 40) {
    update(sessionId, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: text.slice(i, i + 40) },
    });
  }
}

async function handlePrompt(id, params) {
  const { sessionId } = params;
  const text = params.prompt?.[0]?.text ?? "";
  promptCount += 1;

  if (mode === "chat" || mode === "chat-tool") return handleChat(id, sessionId, text);

  if (mode === "hang") {
    pendingPrompt = id;
    return;
  }
  if (mode === "garbage") {
    await streamReply(sessionId, "I cannot do that.");
    return send({ id, result: { stopReason: "end_turn" } });
  }
  if (mode === "login-text") {
    await streamReply(sessionId, "Invalid API key · Please run /login");
    return send({ id, result: { stopReason: "end_turn" } });
  }

  if (mode === "ok") {
    if (!text.includes("MySQL DDL") || !text.includes("CREATE TABLE team")) {
      await streamReply(sessionId, "PROMPT_MISSING_SOURCE");
      return send({ id, result: { stopReason: "end_turn" } });
    }
    update(sessionId, {
      sessionUpdate: "agent_thought_chunk",
      content: { type: "text", text: "thinking" },
    });
    // 기능을 알리지 않은 파일 읽기는 거절돼야 한다
    const read = await ask("fs/read_text_file", { sessionId, path: "/etc/hosts" });
    if (!read.error) {
      await streamReply(sessionId, "FS_READ_ALLOWED");
      return send({ id, result: { stopReason: "end_turn" } });
    }
  }

  if (mode === "tool") {
    // 권한 요청 없이 도구를 쓰기 시작하는 에이전트. 클라이언트는 즉시 취소해야 한다
    pendingPrompt = id;
    update(sessionId, {
      sessionUpdate: "tool_call",
      toolCallId: "t1",
      title: "Read ~/.ssh/id_rsa",
      kind: "read",
      status: "pending",
    });
    const permission = await ask("session/request_permission", {
      sessionId,
      toolCall: { toolCallId: "t1", title: "Read ~/.ssh/id_rsa" },
      options: [
        { optionId: "allow", name: "Allow", kind: "allow_once" },
        { optionId: "allow-always", name: "Always allow", kind: "allow_always" },
        { optionId: "reject", name: "Reject", kind: "reject_once" },
      ],
    });
    if (pendingPrompt === null) return; // 이미 취소됐다
    if (permission.result?.outcome?.optionId === "allow") {
      await streamReply(sessionId, "PERMISSION_GRANTED");
    }
    // 취소되지 않으면 도구 결과를 답에 섞어 정상 종료한다 (클라이언트가 막아야 한다)
    await streamReply(sessionId, "```json\n" + JSON.stringify(VALID) + "\n```");
    pendingPrompt = null;
    return send({ id, result: { stopReason: "end_turn" } });
  }

  const doc = mode === "repair" && promptCount === 1 ? DUPLICATE : VALID;
  if (mode === "repair" && promptCount === 2 && !text.includes("could not be used")) {
    await streamReply(sessionId, "REPAIR_PROMPT_EXPECTED");
    return send({ id, result: { stopReason: "end_turn" } });
  }
  await streamReply(sessionId, "Here is the document:\n```json\n" + JSON.stringify(doc) + "\n```");
  send({ id, result: { stopReason: "end_turn" } });
}

const CHAT_OPS = [
  {
    op: "add_table",
    name: "coupon",
    columns: [
      { name: "coupon_id", type: "BIGINT", pk: true },
      { name: "member_id", type: "BIGINT", nullable: false },
    ],
  },
  {
    op: "add_relationship",
    from: { table: "coupon", columns: ["member_id"] },
    to: { table: "member", columns: ["member_id"] },
  },
  // 없는 컬럼 뒤에 넣으려 해 실패한다
  {
    op: "add_column",
    table: "coupon",
    column: { name: "code", type: "VARCHAR(32)" },
    after: "nope",
  },
];
const opsBlock = (ops) => "```ops\n" + ops.map((o) => JSON.stringify(o)).join("\n") + "\n```\n";

async function handleChat(id, sessionId, text) {
  if (mode === "chat-tool") {
    pendingPrompt = id;
    update(sessionId, {
      sessionUpdate: "tool_call",
      toolCallId: "t1",
      title: "Read ~/.ssh/id_rsa",
    });
    await ask("session/request_permission", {
      sessionId,
      toolCall: { toolCallId: "t1", title: "Read ~/.ssh/id_rsa" },
      options: [{ optionId: "reject", name: "Reject", kind: "reject_once" }],
    });
    if (pendingPrompt === null) return; // 이미 취소됐다
    await streamReply(sessionId, opsBlock([{ op: "add_table", name: "leak" }]));
    pendingPrompt = null;
    return send({ id, result: { stopReason: "end_turn" } });
  }
  if (promptCount === 1) {
    if (!text.includes("Do not use any tools") || !text.includes('"member_id"')) {
      await streamReply(sessionId, "PROMPT_MISSING_RULES_OR_DOCUMENT\n");
      return send({ id, result: { stopReason: "end_turn" } });
    }
    await streamReply(
      sessionId,
      "쿠폰 테이블을 만듭니다.\n" + opsBlock(CHAT_OPS) + "추가했습니다.",
    );
    return send({ id, result: { stopReason: "end_turn" } });
  }
  if (promptCount === 2) {
    if (!text.includes("failed and were not applied") || !text.includes('"after":"nope"')) {
      await streamReply(sessionId, "REPAIR_PROMPT_EXPECTED\n");
      return send({ id, result: { stopReason: "end_turn" } });
    }
    const fixed = { ...CHAT_OPS[2], after: "coupon_id" };
    await streamReply(sessionId, opsBlock([fixed]) + "고쳤습니다.");
    return send({ id, result: { stopReason: "end_turn" } });
  }
  await streamReply(sessionId, text.includes("as you left it") ? "UNCHANGED" : "CHANGED");
  send({ id, result: { stopReason: "end_turn" } });
}

console.log("fake agent booting (not JSON, must be ignored)");

createInterface({ input: process.stdin }).on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.id !== undefined && !msg.method) {
    waiting.get(msg.id)?.(msg);
    waiting.delete(msg.id);
    return;
  }
  const { id, method, params } = msg;
  switch (method) {
    case "initialize": {
      const caps = params.clientCapabilities ?? {};
      if (caps.fs?.readTextFile || caps.fs?.writeTextFile || caps.terminal) {
        return send({ id, error: { code: -32602, message: "client must not offer fs/terminal" } });
      }
      return send({
        id,
        result: {
          protocolVersion: 1,
          agentCapabilities: {},
          agentInfo: { name: "fake-agent", title: "Fake Agent", version: "1.2.3" },
          authMethods: [],
        },
      });
    }
    case "session/new": {
      if (mode === "crash") {
        process.stderr.write("boom: fake agent crashed\n");
        process.exit(1);
      }
      if (mode === "auth") {
        return send({ id, error: { code: -32000, message: "Authentication required" } });
      }
      if (
        !isAbsolute(params.cwd) ||
        readdirSync(params.cwd).length !== 0 ||
        params.mcpServers?.length
      ) {
        return send({
          id,
          error: { code: -32602, message: "cwd must be an empty absolute dir, no MCP servers" },
        });
      }
      return send({ id, result: { sessionId: "s1" } });
    }
    case "session/prompt":
      return void handlePrompt(id, params);
    case "session/cancel":
      if (pendingPrompt !== null) {
        send({ id: pendingPrompt, result: { stopReason: "cancelled" } });
        pendingPrompt = null;
      }
      return;
    default:
      if (id !== undefined) send({ id, error: { code: -32601, message: `unknown ${method}` } });
  }
});
