import type ExcelJS from "exceljs";
import { buffCards } from "../data/game_data.js";

const BUFF_NAME_MAP = new Map<string, string>(buffCards.map((c) => [c.id, c.name]));

const DEFAULT_WRAP_HEADERS = new Set([
  "决策理由",
  "推理",
  "原始思考过程",
  "动作摘要",
  "动作",
  "内容",
  "备注",
  "社交档依据",
  "社交依据",
  "详情",
  "理由",
  "原因",
  "警告",
  "失败原因",
  "中文说明",
  "财富曲线",
  "模型列表",
]);

export function buffCardName(cardId: string | null | undefined): string {
  if (!cardId) return "";
  return BUFF_NAME_MAP.get(cardId) ?? cardId;
}

export function formatLocalTime(ts: number | string | null | undefined): string {
  if (!ts) return "";
  const d = typeof ts === "number" ? new Date(ts) : new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function estimateDisplayWidth(val: unknown): number {
  if (val == null) return 0;
  const s = String(val);
  let maxLine = 0;
  for (const line of s.split(/\r?\n/)) {
    let w = 0;
    for (let i = 0; i < line.length; i++) {
      w += line.charCodeAt(i) > 127 ? 2 : 1;
    }
    if (w > maxLine) maxLine = w;
  }
  return maxLine;
}

/** 统一精装 Excel 工作表：首行冻结、表头底色加粗、智能列宽、长文本自动换行 */
export function styleWorksheet(
  ws: ExcelJS.Worksheet,
  opts?: { wrapColumns?: string[] }
): void {
  const colCount = ws.columnCount || 0;
  if (colCount <= 0) return;

  const extraWrap = new Set(opts?.wrapColumns ?? []);
  ws.views = [{ state: "frozen", ySplit: 1 }];
  ws.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: colCount },
  };

  const headerRow = ws.getRow(1);
  headerRow.height = 24;
  headerRow.eachCell({ includeEmpty: false }, (cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF1E293B" },
    };
    cell.alignment = { vertical: "middle", horizontal: "left" };
    cell.border = {
      bottom: { style: "thin", color: { argb: "FF475569" } },
    };
  });

  const headers: string[] = [];
  for (let c = 1; c <= colCount; c++) {
    headers[c] = String(headerRow.getCell(c).value ?? "").trim();
  }

  const maxRowSample = Math.min(ws.rowCount, 200);
  for (let c = 1; c <= colCount; c++) {
    const header = headers[c] ?? "";
    const isWrap = DEFAULT_WRAP_HEADERS.has(header) || extraWrap.has(header);
    let maxW = estimateDisplayWidth(header);
    for (let r = 2; r <= maxRowSample; r++) {
      const val = ws.getRow(r).getCell(c).value;
      const w = estimateDisplayWidth(val);
      if (w > maxW) maxW = w;
    }
    const col = ws.getColumn(c);
    if (isWrap) {
      col.width = Math.min(54, Math.max(26, maxW + 4));
    } else {
      col.width = Math.min(34, Math.max(10, maxW + 4));
    }
  }

  ws.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      const header = headers[colNumber] ?? "";
      const isWrap = DEFAULT_WRAP_HEADERS.has(header) || extraWrap.has(header);
      cell.alignment = {
        vertical: isWrap ? "top" : "middle",
        horizontal: "left",
        wrapText: isWrap,
      };
    });
  });
}
