/**
 * Decode a raw EpT declaration tree into a flat `{ fields, lists }` record.
 *
 * Design:
 *  - `fields[]`    — direct UUID fields that our schema knows how to label
 *                    (spouse name, marital status, regime de bens, etc).
 *                    UUIDs that merely duplicate the top-level declaration
 *                    summary (entity, board, role, natureType, dates) are
 *                    dropped to avoid redundancy.
 *  - `lists[]`     — list rows (shareholdings, properties, activities…)
 *                    preserved in raw {colN → value} form. Column semantics
 *                    are ambiguous across list templates and are resolved at
 *                    the consumer layer.
 *  - `hiddenByReason` — a summary of fields hidden by `isVisible:false`,
 *                    grouped by the EpT reason code.
 *  - Fields with `isVisible:false` are always dropped — they reflect
 *                    opposition rights or legal exclusions.
 */

import schemaJson from "./form-schema.json" assert { type: "json" };

interface FieldDef {
  uuid: string;
  type: string;
  i18nKey: string;
  label: string | null;
  sensitivity: "public" | "sensitive";
}
interface SchemaBundle {
  fields: Record<string, FieldDef>;
  listColumns: Record<string, unknown[]>;
}

const SCHEMA = schemaJson as unknown as SchemaBundle;

/**
 * UUIDs whose values duplicate fields already present in the declaration
 * summary (entity label, board label, role label, dates, etc). We skip these
 * in the decoded output — they're redundant noise.
 */
const SUMMARY_DUPLICATE_UUIDS = new Set<string>([
  "f649defc-e001-4866-9c2b-01ed9fa80eef", // Natureza da declaração
  "d34934dc-dc8f-4515-abc3-eb2a16d58ed1", // Titular (== holderId)
  "c83b94a8-5d7a-4061-a001-0c3522d2e533", // Entidade (== entityId; label in summary)
  "21cdd43f-aebd-43c1-8b47-0eafedb644c8", // Órgão (== boardId)
  "5a4b3e2d-c82c-49f8-a1c0-5ad86ddb0d67", // Cargo/Função (== roleId)
  "418cdc5e-7f77-4922-b0b7-3ab6b2f84c6f", // Data início (== startDate)
  "5783eba6-4662-4e01-a1ab-14dbe7bb693c", // Data cessação (== endDate)
  "c0a2f813-fb84-4923-b7a1-55cef0c5fc1b", // Nome Completo (== holder name)
  "d155af2b-21e9-475f-be81-8e42bc5a5641", // NIF (== top-level nif)
]);

export interface DecodeOutput {
  fields: Array<{ uuid: string; label: string | null; type: string; value: unknown }>;
  lists: Array<{
    templateUuid: string;
    rowIndex: number;
    cells: Record<string, unknown>;
  }>;
  hiddenByReason: Record<string, number>;
}

interface Node {
  key: string;
  value: unknown;
  isVisible?: boolean;
  reason?: number;
}

function isNode(x: unknown): x is Node {
  return (
    !!x &&
    typeof x === "object" &&
    "key" in (x as Record<string, unknown>) &&
    "value" in (x as Record<string, unknown>)
  );
}

const ROW_INSTANCE_KEY =
  /^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})_(\d+)$/;
const COL_KEY =
  /^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})-col(\d+)$/;

function walk(node: Node, out: DecodeOutput): void {
  if (node.isVisible === false) {
    const r = String(node.reason ?? "unknown");
    out.hiddenByReason[r] = (out.hiddenByReason[r] ?? 0) + 1;
    return;
  }

  // Row instance: `${uuid}_<N>` with array of cell nodes.
  const rowMatch = node.key.match(ROW_INSTANCE_KEY);
  if (rowMatch && Array.isArray(node.value)) {
    const templateUuid = rowMatch[1]!;
    const rowIndex = parseInt(rowMatch[2]!, 10);
    const cells: Record<string, unknown> = {};
    for (const child of node.value) {
      if (!isNode(child)) continue;
      if (child.isVisible === false) {
        const r = String(child.reason ?? "unknown");
        out.hiddenByReason[r] = (out.hiddenByReason[r] ?? 0) + 1;
        continue;
      }
      const m = child.key.match(COL_KEY);
      if (!m) continue;
      cells[`col${m[2]}`] = child.value;
    }
    // Only keep rows that have at least one non-null cell — otherwise it's a
    // placeholder row for an empty list and adds no value.
    const anyNonNull = Object.values(cells).some(
      (v) => v !== null && v !== undefined && v !== "",
    );
    if (anyNonNull) {
      out.lists.push({ templateUuid, rowIndex, cells });
    }
    return;
  }

  // Direct field with a known schema entry.
  const def = SCHEMA.fields[node.key];
  if (def && !SUMMARY_DUPLICATE_UUIDS.has(node.key)) {
    // Skip empty direct fields — they contribute noise.
    if (node.value !== null && node.value !== undefined && node.value !== "") {
      out.fields.push({
        uuid: node.key,
        label: def.label,
        type: def.type,
        value: node.value,
      });
    }
    return;
  }

  // Container: recurse.
  if (Array.isArray(node.value)) {
    for (const child of node.value) {
      if (isNode(child)) walk(child, out);
    }
  }
}

export function decode(declarationDataTree: unknown): DecodeOutput {
  const out: DecodeOutput = {
    fields: [],
    lists: [],
    hiddenByReason: {},
  };
  if (isNode(declarationDataTree)) walk(declarationDataTree, out);
  return out;
}
