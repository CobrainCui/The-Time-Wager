import React from "react";

/**
 * 规则助手回复的轻量排版：只支持 加粗 / 列表 / 分段，不渲染 HTML。
 * 知识库与模型偶尔会带 markdown 标记，这里做最小解析，避免玩家看到 `**` 原文。
 */

type Block =
  | { kind: "paragraph"; lines: string[] }
  | { kind: "list"; ordered: boolean; items: string[] };

const BULLET_RE = /^\s*(?:[-*•·]|\d+[.、)])\s+(.*)$/;
const HEADING_RE = /^\s*#{1,6}\s+(.*)$/;

function parseBlocks(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      blocks.push({ kind: "paragraph", lines: paragraph });
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list) {
      blocks.push({ kind: "list", ordered: list.ordered, items: list.items });
      list = null;
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (line.trim() === "") {
      flushParagraph();
      flushList();
      continue;
    }
    const bullet = line.match(BULLET_RE);
    if (bullet) {
      flushParagraph();
      const ordered = /^\s*\d/.test(line);
      if (!list) list = { ordered, items: [] };
      list.items.push(bullet[1]);
      continue;
    }
    flushList();
    const heading = line.match(HEADING_RE);
    paragraph.push(heading ? heading[1] : line);
  }
  flushParagraph();
  flushList();
  return blocks;
}

/** 行内加粗：`**文字**` → <strong>；其余按纯文本输出。 */
function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*/g;
  let last = 0;
  let index = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    nodes.push(
      <strong key={`${keyPrefix}-b${index}`} className="rule-agent-rich-strong">
        {match[1]}
      </strong>
    );
    last = match.index + match[0].length;
    index += 1;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

export interface RuleAgentRichTextProps {
  text: string;
}

export const RuleAgentRichText: React.FC<RuleAgentRichTextProps> = ({ text }) => {
  const blocks = parseBlocks(text);
  return (
    <div className="rule-agent-rich">
      {blocks.map((block, i) => {
        if (block.kind === "list") {
          const ListTag = block.ordered ? "ol" : "ul";
          return (
            <ListTag key={`l${i}`} className="rule-agent-rich-list">
              {block.items.map((item, j) => (
                <li key={`l${i}-${j}`}>{renderInline(item, `l${i}-${j}`)}</li>
              ))}
            </ListTag>
          );
        }
        return (
          <p key={`p${i}`} className="rule-agent-rich-p">
            {block.lines.map((line, j) => (
              <React.Fragment key={`p${i}-${j}`}>
                {j > 0 && <br />}
                {renderInline(line, `p${i}-${j}`)}
              </React.Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
};
