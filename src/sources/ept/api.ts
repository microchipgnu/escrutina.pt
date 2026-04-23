/**
 * Typed client for the Entidade para a Transparência public API.
 *
 * All endpoints are POST with JSON body; no auth required for public data.
 * The SPA at entidadetransparencia.pt consumes this same API.
 */

import { z } from "zod";

const API_BASE = "https://api.entidadetransparencia.pt";
const UA =
  "corrupto-pt-bot/0.1 (civic-tech research; contact: contact@corrupto.pt)";

const EptEnvelope = <T extends z.ZodType>(dataSchema: T) =>
  z.object({
    code: z.number(),
    description: z.string(),
    messageId: z.string(),
    externalMessageId: z.string(),
    data: dataSchema,
  });

async function eptPost<T extends z.ZodType>(
  path: string,
  body: unknown,
  dataSchema: T,
): Promise<z.infer<T>> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: {
      "User-Agent": UA,
      Accept: "application/json, text/plain, */*",
      "Accept-Language": "pt-PT,pt;q=0.9,en;q=0.5",
      "Content-Type": "application/json",
      Referer: "https://entidadetransparencia.pt/",
      Origin: "https://entidadetransparencia.pt",
    },
    body: JSON.stringify(body ?? {}),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new Error(`EpT ${path} -> ${res.status}: ${txt.slice(0, 300)}`);
  }
  const json = (await res.json()) as unknown;
  const parsed = EptEnvelope(dataSchema).parse(json);
  return parsed.data;
}

// Reference entity: a `{value, label}` enum row used across the API.
const Lookup = z.object({
  value: z.number().int(),
  label: z.string(),
});
export type Lookup = z.infer<typeof Lookup>;

const HolderBase = z.object({
  id: z.number().int(),
  name: z.string(),
  userFOId: z.number().int().nullable().optional(),
});
export type Holder = z.infer<typeof HolderBase>;

/**
 * One row from `/publicquery/search` — a declaration summary for a given holder.
 * Only the fields we depend on are validated strictly; extras are allowed.
 */
const SearchItem = z
  .object({
    id: z.number().int(),
    declarativeMomentTypeId: z.number().int().nullable().optional(),
    natureTypeId: z.number().int().nullable().optional(),
    natureType: z.string().nullable().optional(),
    stateTypeId: z.number().int().nullable().optional(),
    entity: z.string().nullable().optional(),
    board: z.string().nullable().optional(),
    role: z.string().nullable().optional(),
    holder: z.string().nullable().optional(),
    startDate: z.string().nullable().optional(),
    endDate: z.string().nullable().optional(),
    deliveryDate: z.string().nullable().optional(),
    year: z.number().int().nullable().optional(),
  })
  .passthrough();
export type SearchItem = z.infer<typeof SearchItem>;

const SearchResult = z.object({
  elapseTime: z.string().optional(),
  items: z.array(SearchItem),
  totalItems: z.number().int().optional(),
});

/**
 * One declaration as returned by `/publicquery/getdeclaration`.
 * `.data` holds the dynamic UUID-keyed form tree; we keep it as `unknown`
 * and decode progressively as we learn the schema.
 */
const Declaration = z
  .object({
    id: z.number().int(),
    holderId: z.number().int(),
    entityId: z.number().int().nullable(),
    boardId: z.number().int().nullable(),
    roleId: z.number().int().nullable(),
    nif: z.string().nullable().optional(),
    startDate: z.string().nullable().optional(),
    endDate: z.string().nullable().optional(),
    natureType: z.number().int(),
    stateType: z.number().int().optional(),
    internalStateTypeId: z.number().int().optional(),
    year: z.number().int().optional(),
    entity: z.string().nullable().optional(),
    board: z.string().nullable().optional(),
    role: z.string().nullable().optional(),
    holder: z.string().nullable().optional(),
    relatedDeclarationId: z.number().int().nullable().optional(),
    alreadyPublished: z.boolean().optional(),
    attachments: z.array(z.unknown()).optional(),
    oppositionKeys: z.array(z.string()).optional(),
    data: z.unknown(),
  })
  .passthrough();
export type Declaration = z.infer<typeof Declaration>;

// ---------- public endpoint wrappers ----------

export async function getHolder(holderId: number): Promise<Holder> {
  const res = await fetch(`${API_BASE}/holder/${holderId}`, {
    headers: { "User-Agent": UA, Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`/holder/${holderId} -> ${res.status}`);
  const json = (await res.json()) as unknown;
  return EptEnvelope(HolderBase).parse(json).data;
}

export async function getAllHolders(): Promise<Lookup[]> {
  return eptPost("/publicquery/getallholders", {}, z.array(Lookup));
}

/**
 * Return holders narrowed by context (entity/board/role).
 * Empty filter behaves like {@link getAllHolders}.
 *
 * Known stable filters we use:
 *   - XVII-legislature Assembly deputies: `{ entityId: 4508, boardId: 2 }`
 *     (returns ~261 — both "Deputado" and "Deputada" rolled up)
 */
export async function getHoldersByContext(params: {
  entityId?: number;
  boardId?: number;
  roleId?: number;
}): Promise<Lookup[]> {
  const body: Record<string, number> = {};
  if (params.entityId !== undefined) body.EntityId = params.entityId;
  if (params.boardId !== undefined) body.BoardId = params.boardId;
  if (params.roleId !== undefined) body.RoleId = params.roleId;
  return eptPost("/publicquery/getallholders", body, z.array(Lookup));
}

export async function getAllEntities(): Promise<Lookup[]> {
  return eptPost("/publicquery/getallentities", {}, z.array(Lookup));
}

export interface SearchParams {
  holderId: number;
  userFOId?: number;
  requiredUser?: boolean;
}

export async function searchDeclarations(
  params: SearchParams,
): Promise<SearchItem[]> {
  const data = await eptPost(
    "/publicquery/search",
    {
      HolderId: params.holderId,
      UserFOId: params.userFOId ?? 0,
      RequiredUser: params.requiredUser ?? false,
    },
    SearchResult,
  );
  return data.items;
}

export async function getDeclaration(declarationId: number): Promise<Declaration> {
  return eptPost("/publicquery/getdeclaration", { Id: declarationId }, Declaration);
}

export const EPT_BASE_URL = "https://entidadetransparencia.pt";
export const API_BASE_URL = API_BASE;
